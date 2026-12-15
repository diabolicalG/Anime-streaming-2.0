"""initial schema: providers, provider_secrets, endpoints, audit_logs

Revision ID: 0001
Revises:
Create Date: 2026-12-15

Creates the dedicated ``api_aggregator`` schema (configurable via
AGGREGATOR_SCHEMA) and the four registry tables. Column definitions mirror
``app/models.py`` exactly.
"""
import sqlalchemy as sa
from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def _schema() -> str:
    from app.config import AGGREGATOR_SCHEMA

    return AGGREGATOR_SCHEMA


def upgrade() -> None:
    schema = _schema()
    op.execute(f"CREATE SCHEMA IF NOT EXISTS {schema}")

    op.create_table(
        "providers",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("protocol", sa.String(length=32), nullable=False, server_default="rest"),
        sa.Column("base_url", sa.String(length=512), nullable=False),
        sa.Column("auth_type", sa.String(length=32), server_default="none"),
        sa.Column("capabilities", sa.JSON()),
        sa.Column("priority", sa.Integer(), server_default="5"),
        sa.Column("enabled", sa.Boolean(), server_default=sa.true()),
        sa.Column("health_status", sa.String(length=16), server_default="unknown"),
        sa.Column("last_checked", sa.DateTime()),
        sa.Column("latency_ms", sa.Float()),
        sa.Column("consecutive_failures", sa.Integer(), server_default="0"),
        sa.Column("circuit_state", sa.String(length=16), server_default="closed"),
        sa.Column("circuit_opened_at", sa.DateTime()),
        sa.Column("config", sa.JSON()),
        sa.Column("created_at", sa.DateTime()),
        sa.Column("updated_at", sa.DateTime()),
        schema=schema,
    )
    op.create_table(
        "provider_secrets",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("provider_id", sa.String(length=64), nullable=False),
        sa.Column("key_name", sa.String(length=64), nullable=False),
        sa.Column("encrypted_value", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime()),
        sa.Column("updated_at", sa.DateTime()),
        schema=schema,
    )
    op.create_index(
        "ix_provider_secrets_provider_key",
        "provider_secrets",
        ["provider_id", "key_name"],
        schema=schema,
    )
    op.create_table(
        "endpoints",
        sa.Column("id", sa.String(length=128), primary_key=True),
        sa.Column("provider_id", sa.String(length=64), nullable=False),
        sa.Column("path", sa.String(length=512), nullable=False),
        sa.Column("method", sa.String(length=8), server_default="GET"),
        sa.Column("rate_limit_rpm", sa.Integer(), server_default="60"),
        sa.Column("timeout_ms", sa.Integer(), server_default="5000"),
        sa.Column("schema_def", sa.JSON()),
        schema=schema,
    )
    op.create_table(
        "audit_logs",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("action", sa.String(length=64)),
        sa.Column("actor", sa.String(length=64)),
        sa.Column("detail", sa.JSON()),
        sa.Column("created_at", sa.DateTime()),
        schema=schema,
    )


def downgrade() -> None:
    schema = _schema()
    op.drop_table("audit_logs", schema=schema)
    op.drop_table("endpoints", schema=schema)
    op.drop_index("ix_provider_secrets_provider_key", table_name="provider_secrets", schema=schema)
    op.drop_table("provider_secrets", schema=schema)
    op.drop_table("providers", schema=schema)
