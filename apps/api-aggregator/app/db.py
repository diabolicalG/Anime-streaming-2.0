import logging
import re
from urllib.parse import quote, urlsplit, urlunsplit

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from .config import ASYNC_DATABASE_URL, AGGREGATOR_SCHEMA, DB_ROLE, DB_ROLE_PASSWORD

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


async def init_db():
    """Provision schema/tables via the privileged bootstrap connection, then
    switch ALL runtime access to the restricted role.

    Fails loudly (RuntimeError) if the restricted role cannot be created or
    used — there is intentionally no fallback to the privileged connection.
    Remediation: run scripts/init-db-role.sql once as a superuser.
    """
    global SessionLocal
    if not ASYNC_DATABASE_URL:
        raise RuntimeError("DATABASE_URL is required (no hardcoded default)")
    if not DB_ROLE_PASSWORD:
        raise RuntimeError(
            "AGGREGATOR_DB_PASSWORD is required for the restricted runtime role "
            "(no silent fallback to the privileged connection)"
        )
    _validate_ident(DB_ROLE, "role")
    _validate_ident(AGGREGATOR_SCHEMA, "schema")

    admin_engine = create_async_engine(ASYNC_DATABASE_URL, echo=False, pool_pre_ping=True)
    try:
        async with admin_engine.begin() as conn:
            await conn.execute(text(f"CREATE SCHEMA IF NOT EXISTS {AGGREGATOR_SCHEMA}"))
        from .models import Base

        async with admin_engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        try:
            async with admin_engine.begin() as conn:
                await _ensure_role(conn, AGGREGATOR_SCHEMA, DB_ROLE, DB_ROLE_PASSWORD)
        except Exception as e:
            raise RuntimeError(
                f"Restricted DB role '{DB_ROLE}' could not be provisioned ({type(e).__name__}). "
                "The bootstrap user needs CREATEROLE, or run scripts/init-db-role.sql once "
                "as a Postgres superuser. Refusing to fall back to the privileged connection."
            ) from e
    finally:
        await admin_engine.dispose()

    restricted_url = _restricted_url(ASYNC_DATABASE_URL, DB_ROLE, DB_ROLE_PASSWORD)
    restricted_engine = create_async_engine(restricted_url, echo=False, pool_pre_ping=True)
    try:
        async with restricted_engine.connect() as conn:
            current = await conn.scalar(text("SELECT current_user"))
            if current != DB_ROLE:
                raise RuntimeError(f"Restricted connection authenticated as {current!r}, expected {DB_ROLE!r}")
            # Probe: role must be able to read its own schema tables.
            await conn.execute(text(f"SELECT 1 FROM {AGGREGATOR_SCHEMA}.providers LIMIT 1"))
    except RuntimeError:
        raise
    except Exception as e:
        await restricted_engine.dispose()
        raise RuntimeError(
            f"Restricted DB role '{DB_ROLE}' is not usable ({type(e).__name__}). "
            "Run scripts/init-db-role.sql as a superuser and check AGGREGATOR_DB_PASSWORD."
        ) from e

    SessionLocal = async_sessionmaker(restricted_engine, expire_on_commit=False, class_=AsyncSession)
    logger.info("Database initialized via restricted role %s (schema=%s)", DB_ROLE, AGGREGATOR_SCHEMA)


async def get_session() -> AsyncSession:
    if SessionLocal is None:
        raise RuntimeError("Database not initialized: init_db() has not run (restricted role required)")
    async with SessionLocal() as session:
        yield session
