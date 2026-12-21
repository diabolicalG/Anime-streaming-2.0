from datetime import datetime

from sqlalchemy import (
    JSON, Boolean, Column, DateTime, Float, ForeignKey, Index, Integer, String, Text,
    UniqueConstraint,
)
from sqlalchemy.orm import declarative_base

from .config import AGGREGATOR_SCHEMA

Base = declarative_base()


def _schema():
    return AGGREGATOR_SCHEMA


class Provider(Base):
    __tablename__ = "providers"
    __table_args__ = {"schema": AGGREGATOR_SCHEMA}

    id = Column(String(64), primary_key=True)
    name = Column(String(128), nullable=False)
    protocol = Column(String(32), nullable=False, default="rest")
    base_url = Column(String(512), nullable=False)
    auth_type = Column(String(32), default="none")
    capabilities = Column(JSON, default=list)
    priority = Column(Integer, default=5)
    enabled = Column(Boolean, default=True)
    health_status = Column(String(16), default="unknown")
    last_checked = Column(DateTime, nullable=True)
    latency_ms = Column(Float, nullable=True)
    consecutive_failures = Column(Integer, default=0)
    circuit_state = Column(String(16), default="closed")
    circuit_opened_at = Column(DateTime, nullable=True)
    config = Column(JSON, default=dict)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class ProviderSecret(Base):
    __tablename__ = "provider_secrets"
    __table_args__ = (
        # Unique constraint prevents duplicate (provider_id, key_name) even under
        # concurrent writes; the index still serves lookups.
        UniqueConstraint("provider_id", "key_name", name="uq_provider_secrets_provider_key"),
        Index("ix_provider_secrets_provider_key", "provider_id", "key_name"),
        {"schema": AGGREGATOR_SCHEMA},
    )

    id = Column(String(64), primary_key=True)
    provider_id = Column(
        String(64),
        ForeignKey(f"{AGGREGATOR_SCHEMA}.providers.id", ondelete="CASCADE"),
        nullable=False,
    )
    key_name = Column(String(64), nullable=False)
    encrypted_value = Column(Text, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class Endpoint(Base):
    __tablename__ = "endpoints"
    __table_args__ = {"schema": AGGREGATOR_SCHEMA}

    id = Column(String(128), primary_key=True)
    provider_id = Column(String(64), nullable=False)
    path = Column(String(512), nullable=False)
    method = Column(String(8), default="GET")
    rate_limit_rpm = Column(Integer, default=60)
    timeout_ms = Column(Integer, default=5000)
    schema_def = Column(JSON, default=dict)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    __table_args__ = {"schema": AGGREGATOR_SCHEMA}

    id = Column(Integer, primary_key=True, autoincrement=True)
    action = Column(String(64))
    actor = Column(String(64))
    detail = Column(JSON, default=dict)
    created_at = Column(DateTime, default=datetime.utcnow)


class Session(Base):
    """Server-side refresh-token session tracking.

    One row per active refresh token. The jti (JWT ID) is the primary key.
    A "family" is the chain of rotated tokens: replaced_by links a revoked
    token to its successor, enabling reuse-detection and family-wide
    revocation on logout.
    """
    __tablename__ = "sessions"
    __table_args__ = (
        Index("ix_sessions_username", "username"),
        Index("ix_sessions_revoked", "revoked_at"),
        {"schema": AGGREGATOR_SCHEMA},
    )

    jti = Column(String(64), primary_key=True)
    username = Column(String(64), nullable=False)
    family_id = Column(String(64), nullable=False, index=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    expires_at = Column(DateTime, nullable=False)
    revoked_at = Column(DateTime, nullable=True)
    replaced_by = Column(String(64), nullable=True)  # jti of the token that rotated this one
    # jti of the token this one replaced (None for the original login token)
    replaced_from = Column(String(64), nullable=True)

