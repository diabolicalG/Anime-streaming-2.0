import asyncio
import logging
import re
from pathlib import Path
from urllib.parse import quote, urlsplit, urlunsplit

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from .config import (
    AGGREGATOR_SCHEMA,
    ALLOW_PRIVILEGED_DB_FALLBACK,
    ASYNC_DATABASE_URL,
    DB_ROLE,
    DB_ROLE_PASSWORD,
    IS_PRODUCTION,
)

logger = logging.getLogger(__name__)

# Runtime session factory. Bound ONLY to the restricted-role engine by
# init_db(); stays None until then so accidental privileged use is impossible
# through this path. Registry accesses it dynamically (db.SessionLocal).
SessionLocal = None

_TABLES = ("providers", "provider_secrets", "endpoints", "audit_logs")


def _validate_ident(name: str, what: str):
    if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name or ""):
        raise RuntimeError(f"Invalid {what} identifier: {name!r}")


def role_grant_statements(schema: str, role: str, database: str):
    """Least-privilege grants for the restricted runtime role.

    Only: CONNECT on the app database, USAGE on the aggregator schema,
    DML on the four registry tables, sequence usage (audit id), and default
    privileges for future tables/sequences in the schema. No access to the
    public schema or any other database object.
    """
    return [
        f"GRANT CONNECT ON DATABASE {database} TO {role}",
        f"GRANT USAGE ON SCHEMA {schema} TO {role}",
        f"GRANT SELECT, INSERT, UPDATE, DELETE ON {schema}.providers, {schema}.provider_secrets, {schema}.endpoints, {schema}.audit_logs TO {role}",
        f"GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA {schema} TO {role}",
        f"ALTER DEFAULT PRIVILEGES IN SCHEMA {schema} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {role}",
        f"ALTER DEFAULT PRIVILEGES IN SCHEMA {schema} GRANT USAGE, SELECT ON SEQUENCES TO {role}",
    ]


def _restricted_url(admin_url: str, role: str, password: str) -> str:
    parts = urlsplit(admin_url)
    netloc = f"{quote(role, safe='')}:{quote(password, safe='')}@{parts.hostname or 'localhost'}"
    if parts.port:
        netloc += f":{parts.port}"
    return urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))


async def _ensure_role(conn, schema: str, role: str, password: str):
    _validate_ident(role, "role")
    _validate_ident(schema, "schema")
    database = await conn.scalar(text("SELECT current_database()"))
    _validate_ident(database, "database")
    # Utility statements cannot bind parameters; escape the env-supplied
    # password literal correctly (config value, never request input).
    pw_literal = "'" + password.replace("'", "''") + "'"
    await conn.execute(text(
        "DO $$ BEGIN "
        f"IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{role}') THEN "
        f"CREATE ROLE {role} LOGIN PASSWORD {pw_literal}; "
        "ELSE "
        f"ALTER ROLE {role} LOGIN PASSWORD {pw_literal}; "
        "END IF; END $$"
    ))
    for stmt in role_grant_statements(schema, role, database):
        await conn.execute(text(stmt))


def _fallback_allowed() -> bool:
    """Dev-only privileged fallback gate (never in production)."""
    return (not IS_PRODUCTION) and ALLOW_PRIVILEGED_DB_FALLBACK


async def _ensure_schema_migrated(admin_engine) -> None:
    """Run Alembic migrations -- the authoritative schema owner.

    Startup no longer creates tables directly (``create_all`` was removed):
    the schema is owned exclusively by migrations, so a fresh install is
    indistinguishable from an upgraded one. Recovery cases:
    - Legacy installs provisioned by the old ``create_all`` path (tables
      exist, no ``alembic_version``) are stamped at head, then upgraded.
    - Interrupted migrations leave Postgres DDL rolled back with the version
      unchanged, so re-running ``upgrade head`` safely retries.

    A session-level advisory lock serializes migration across processes, so
    multiple replicas starting simultaneously cannot race DDL. Alembic's env
    drives its own event loop (``asyncio.run``), so the migration itself runs
    in a worker thread while the lock connection is held by this loop.
    """
    lock_key = 727272727
    async with admin_engine.connect() as lock_conn:
        await lock_conn.execute(text(f"SELECT pg_advisory_lock({lock_key})"))
        try:
            tables_exist = await lock_conn.scalar(
                text(f"SELECT to_regclass('{AGGREGATOR_SCHEMA}.providers') IS NOT NULL")
            )
            version_exists = await lock_conn.scalar(
                text(f"SELECT to_regclass('{AGGREGATOR_SCHEMA}.alembic_version') IS NOT NULL")
            )
            alembic_ini = Path(__file__).resolve().parent.parent / "alembic.ini"

            def _run() -> None:
                from alembic.config import Config

                from alembic import command

                cfg = Config(str(alembic_ini))
                if tables_exist and not version_exists:
                    logger.warning(
                        "Legacy create_all install detected (tables exist, no alembic_version); "
                        "stamping head before upgrade"
                    )
                    command.stamp(cfg, "head")
                command.upgrade(cfg, "head")

            await asyncio.to_thread(_run)
        finally:
            await lock_conn.execute(text(f"SELECT pg_advisory_unlock({lock_key})"))
    logger.info("Database migrations applied (schema=%s)", AGGREGATOR_SCHEMA)


async def init_db():
    """Apply Alembic migrations via the privileged bootstrap connection,
    provision the restricted role, then switch ALL runtime access to it.

    Schema is owned exclusively by Alembic migrations (no startup
    ``create_all``); see ``_ensure_schema_migrated``.

    Fails loudly (RuntimeError) if the restricted role cannot be created or
    used. The ONLY exception is a deliberate development escape hatch:
    when ``AGGREGATOR_ALLOW_PRIVILEGED_DB_FALLBACK=1`` is set outside
    production, runtime queries fall back to the bootstrap connection with a
    loud warning (e.g. local dev where the bootstrap user lacks CREATEROLE).
    Production always fails loud -- ``validate_config`` rejects the flag.
    """
    global SessionLocal
    if not ASYNC_DATABASE_URL:
        raise RuntimeError("DATABASE_URL is required (no hardcoded default)")
    _validate_ident(DB_ROLE, "role")
    _validate_ident(AGGREGATOR_SCHEMA, "schema")

    fallback_allowed = _fallback_allowed()

    admin_engine = create_async_engine(ASYNC_DATABASE_URL, echo=False, pool_pre_ping=True)
    async with admin_engine.begin() as conn:
        await conn.execute(text(f"CREATE SCHEMA IF NOT EXISTS {AGGREGATOR_SCHEMA}"))
    # Alembic is the authoritative schema owner (create_all removed).
    await _ensure_schema_migrated(admin_engine)

    def _bind(engine):
        global SessionLocal
        SessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

    def _fallback(why: str):
        logger.warning(
            "PRIVILEGED DB FALLBACK ACTIVE (%s): runtime queries use the bootstrap "
            "connection. Development-only escape hatch; unset "
            "AGGREGATOR_ALLOW_PRIVILEGED_DB_FALLBACK and provision the restricted "
            "role (scripts/init-db-role.sql) to remove this.", why,
        )
        _bind(admin_engine)

    if not DB_ROLE_PASSWORD:
        if fallback_allowed:
            _fallback("AGGREGATOR_DB_PASSWORD not set")
            logger.info("Database initialized via privileged fallback (dev)")
            return
        await admin_engine.dispose()
        raise RuntimeError(
            "AGGREGATOR_DB_PASSWORD is required for the restricted runtime role "
            "(no silent fallback to the privileged connection)"
        )

    try:
        async with admin_engine.begin() as conn:
            await _ensure_role(conn, AGGREGATOR_SCHEMA, DB_ROLE, DB_ROLE_PASSWORD)
    except Exception as e:
        if fallback_allowed:
            _fallback(f"role provisioning failed ({type(e).__name__})")
            logger.info("Database initialized via privileged fallback (dev)")
            return
        await admin_engine.dispose()
        raise RuntimeError(
            f"Restricted DB role '{DB_ROLE}' could not be provisioned ({type(e).__name__}). "
            "The bootstrap user needs CREATEROLE, or run scripts/init-db-role.sql once "
            "as a Postgres superuser. Refusing to fall back to the privileged connection."
        ) from e

    restricted_url = _restricted_url(ASYNC_DATABASE_URL, DB_ROLE, DB_ROLE_PASSWORD)
    restricted_engine = create_async_engine(restricted_url, echo=False, pool_pre_ping=True)
    try:
        async with restricted_engine.connect() as conn:
            current = await conn.scalar(text("SELECT current_user"))
            if current != DB_ROLE:
                raise RuntimeError(f"Restricted connection authenticated as {current!r}, expected {DB_ROLE!r}")
            # Probe: role must be able to read its own schema tables.
            await conn.execute(text(f"SELECT 1 FROM {AGGREGATOR_SCHEMA}.providers LIMIT 1"))
    except Exception as e:
        await restricted_engine.dispose()
        if fallback_allowed:
            _fallback(f"restricted role unusable ({type(e).__name__})")
            logger.info("Database initialized via privileged fallback (dev)")
            return
        await admin_engine.dispose()
        raise RuntimeError(
            f"Restricted DB role '{DB_ROLE}' is not usable ({type(e).__name__}). "
            "Run scripts/init-db-role.sql as a superuser and check AGGREGATOR_DB_PASSWORD."
        ) from e

    await admin_engine.dispose()
    _bind(restricted_engine)
    logger.info("Database initialized via restricted role %s (schema=%s)", DB_ROLE, AGGREGATOR_SCHEMA)


async def get_session() -> AsyncSession:
    if SessionLocal is None:
        raise RuntimeError("Database not initialized: init_db() has not run (restricted role required)")
    async with SessionLocal() as session:
        yield session
