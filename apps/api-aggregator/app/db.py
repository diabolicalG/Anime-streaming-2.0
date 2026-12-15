import logging
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy import text
from .config import ASYNC_DATABASE_URL, AGGREGATOR_SCHEMA, DB_ROLE

logger = logging.getLogger(__name__)

engine = create_async_engine(ASYNC_DATABASE_URL, echo=False, pool_pre_ping=True)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def _ensure_restricted_role(conn, role: str):
    """Best-effort: create a dedicated restricted role scoped to the aggregator schema.

    Creating roles requires CREATEROLE/superuser, which the app user may lack;
    failures are logged and non-fatal (the schema still isolates the tables).
    The role is granted USAGE on the schema and DML on its tables only.
    """
    try:
        exists = await conn.scalar(text("SELECT 1 FROM pg_roles WHERE rolname = :r"), {"r": role})
        if not exists:
            # role name is config-controlled (no user input); validated identifier
            if not role.replace("_", "").isalnum():
                logger.warning("Skipping restricted role creation: invalid role name %r", role)
                return
            await conn.execute(text(f"CREATE ROLE {role} NOLOGIN"))
        await conn.execute(text(f"GRANT USAGE ON SCHEMA {AGGREGATOR_SCHEMA} TO {role}"))
        await conn.execute(text(f"GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA {AGGREGATOR_SCHEMA} TO {role}"))
        logger.info("Restricted role ready: %s (schema=%s)", role, AGGREGATOR_SCHEMA)
    except Exception as e:
        logger.warning("Restricted role setup skipped (needs CREATEROLE): %s", e)


async def init_db():
    # ensure schema exists
    async with engine.begin() as conn:
        await conn.execute(text(f"CREATE SCHEMA IF NOT EXISTS {AGGREGATOR_SCHEMA}"))
        await _ensure_restricted_role(conn, DB_ROLE)
    # create tables
    from .models import Base
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    logger.info("Database initialized (schema=%s)", AGGREGATOR_SCHEMA)


async def get_session() -> AsyncSession:
    async with SessionLocal() as session:
        yield session
