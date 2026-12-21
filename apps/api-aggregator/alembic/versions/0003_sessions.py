"""Add sessions table for refresh-token tracking and rotation.

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-21
"""
import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def _schema() -> str:
    from app.config import AGGREGATOR_SCHEMA

    return AGGREGATOR_SCHEMA


def upgrade() -> None:
    schema = _schema()
    op.create_table(
        "sessions",
        sa.Column("jti", sa.String(length=64), primary_key=True),
        sa.Column("username", sa.String(length=64), nullable=False),
        sa.Column("family_id", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime()),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("revoked_at", sa.DateTime()),
        sa.Column("replaced_by", sa.String(length=64)),
        sa.Column("replaced_from", sa.String(length=64)),
        schema=schema,
    )
    op.create_index("ix_sessions_username", "sessions", ["username"], schema=schema)
    op.create_index("ix_sessions_revoked", "sessions", ["revoked_at"], schema=schema)
    op.create_index("ix_sessions_family", "sessions", ["family_id"], schema=schema)


def downgrade() -> None:
    schema = _schema()
    op.drop_index("ix_sessions_family", table_name="sessions", schema=schema)
    op.drop_index("ix_sessions_revoked", table_name="sessions", schema=schema)
    op.drop_index("ix_sessions_username", table_name="sessions", schema=schema)
    op.drop_table("sessions", schema=schema)
