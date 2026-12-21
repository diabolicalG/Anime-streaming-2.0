"""Add FK provider_secrets→providers (ON DELETE CASCADE) and unique (provider_id, key_name).

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-18
"""
import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def _schema() -> str:
    from app.config import AGGREGATOR_SCHEMA

    return AGGREGATOR_SCHEMA


def _constraint_exists(schema: str, table: str, name: str) -> bool:
    bind = op.get_bind()
    result = bind.execute(
        sa.text(
            f"SELECT 1 FROM pg_constraint WHERE conname = :name "
            f"AND conrelid = '{schema}.{table}'::regclass "
            f"AND connamespace = '{schema}'::regnamespace"
        ),
        {"name": name},
    )
    return result.first() is not None


def _index_exists(schema: str, name: str) -> bool:
    bind = op.get_bind()
    result = bind.execute(
        sa.text(
            f"SELECT 1 FROM pg_indexes WHERE schemaname = '{schema}' AND indexname = :name"
        ),
        {"name": name},
    )
    return result.first() is not None


def upgrade() -> None:
    schema = _schema()

    # Drop the existing non-unique index (idempotent).
    if _index_exists(schema, "ix_provider_secrets_provider_key"):
        op.drop_index(
            "ix_provider_secrets_provider_key",
            table_name="provider_secrets",
            schema=schema,
        )

    # Add unique constraint only if it doesn't already exist.
    if not _constraint_exists(schema, "provider_secrets", "uq_provider_secrets_provider_key"):
        op.create_unique_constraint(
            "uq_provider_secrets_provider_key",
            "provider_secrets",
            ["provider_id", "key_name"],
            schema=schema,
        )

    # Add FK only if it doesn't already exist.
    if not _constraint_exists(schema, "provider_secrets", "fk_provider_secrets_provider_id"):
        op.create_foreign_key(
            "fk_provider_secrets_provider_id",
            "provider_secrets",
            "providers",
            ["provider_id"],
            ["id"],
            source_schema=schema,
            referent_schema=schema,
            ondelete="CASCADE",
        )


def downgrade() -> None:
    schema = _schema()
    op.drop_constraint(
        "fk_provider_secrets_provider_id",
        "provider_secrets",
        schema=schema,
        type_="foreignkey",
        if_exists=True,
    )
    op.drop_constraint(
        "uq_provider_secrets_provider_key",
        "provider_secrets",
        schema=schema,
        type_="unique",
        if_exists=True,
    )
    op.create_index(
        "ix_provider_secrets_provider_key",
        "provider_secrets",
        ["provider_id", "key_name"],
        schema=schema,
        unique=False,
    )
