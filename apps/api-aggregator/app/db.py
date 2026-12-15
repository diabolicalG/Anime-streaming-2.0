import logging
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy import text
from .config import ASYNC_DATABASE_URL, AGGREGATOR_SCHEMA

logger = logging.getLogger(__name__)

engine = create_async_engine(ASYNC_DATABASE_URL, echo=False, pool_pre_ping=True)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def init_db():
    # ensure schema exists
    async with engine.begin() as conn:
        await conn.execute(text(f"CREATE SCHEMA IF NOT EXISTS {AGGREGATOR_SCHEMA}"))
    # create tables
    from .models import Base
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    logger.info("Database initialized (schema=%s)", AGGREGATOR_SCHEMA)


async def get_session() -> AsyncSession:
    async with SessionLocal() as session:
        yield session
