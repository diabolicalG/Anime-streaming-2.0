import asyncio
from logging.config import fileConfig

from sqlalchemy import pool, text
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

from alembic import context

# Import app config/models so migrations target the dedicated schema.
from app.config import ASYNC_DATABASE_URL, AGGREGATOR_SCHEMA
from app.models import Base

config = context.config

# Use the async URL from app config (env DATABASE_URL).
config.set_main_option("sqlalchemy.url", ASYNC_DATABASE_URL)

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def _include_object(obj, name, type_, reflected, compare_to):
    """Scope autogenerate to the aggregator schema only.

    The database also hosts the anime backend's ``public`` schema; without
    this filter ``alembic check``/autogenerate would propose dropping
    backend tables. Only objects in AGGREGATOR_SCHEMA are compared.
    """
    schema = getattr(obj, "schema", None)
    if schema is None and hasattr(obj, "table"):
        schema = obj.table.schema
    return schema == AGGREGATOR_SCHEMA


def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        include_schemas=True,
        include_object=_include_object,
        version_table_schema=AGGREGATOR_SCHEMA,
    )
    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        include_schemas=True,
        include_object=_include_object,
        version_table_schema=AGGREGATOR_SCHEMA,
    )
    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    # The version table lives in AGGREGATOR_SCHEMA, which may not exist on a
    # fresh install (the migration's CREATE SCHEMA runs too late). Create it
    # idempotently first so `alembic upgrade head` works from scratch.
    async with connectable.begin() as conn:
        await conn.execute(text(f"CREATE SCHEMA IF NOT EXISTS {AGGREGATOR_SCHEMA}"))
    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await connectable.dispose()


def run_migrations_online() -> None:
    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
