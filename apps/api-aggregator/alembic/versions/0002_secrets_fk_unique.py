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


def upgrade() -> None:
    schema = _schema()
    # Drop the existing non-unique index; replace with a unique constraint.
    op.drop_index(
        "ix_provider_secrets_provider_key",
        table_name="provider_secrets",
        schema=schema,
    )
    op.create_unique_constraint(
        "uq_provider_secrets_provider_key",
        "provider_secrets",
        ["provider_id", "key_name"],
        schema=schema,
    )
    # Add FK with ON DELETE CASCADE so provider deletion removes credentials.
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
    )
    op.drop_constraint(
        "uq_provider_secrets_provider_key",
        "provider_secrets",
        schema=schema,
        type_="unique",
    )
    op.create_index(
        "ix_provider_secrets_provider_key",
        "provider_secrets",
        ["provider_id", "key_name"],
        schema=schema,
        unique=False,
    )
