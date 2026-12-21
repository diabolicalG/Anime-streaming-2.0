import logging
import os
from datetime import UTC, datetime, timedelta

from .config import (
    AGGREGATOR_SCHEMA,
    IS_PRODUCTION,
    JWT_ACCESS_EXPIRY_MINUTES,
    REFRESH_TOKEN_DAYS,
)
from .security import (
    create_access_token,
    create_refresh_token,
    decode_refresh_token,
    decode_token,
    hash_password,
    verify_password,
)
from . import db
from .models import Session
from sqlalchemy import select

logger = logging.getLogger(__name__)

# username -> env var holding its password, and its role
_USER_SPECS = [
    ("admin", "AGGREGATOR_ADMIN_PASSWORD", "admin"),
    ("operator", "AGGREGATOR_OPERATOR_PASSWORD", "operator"),
    ("viewer", "AGGREGATOR_VIEWER_PASSWORD", "viewer"),
]

_users_cache = None
_dev_warned = False


def get_users() -> dict:
    """Return the user store, built from environment passwords.

    Production: accounts exist ONLY when their password env var is set
    (validate_config additionally requires the admin password). There are
    no default credentials in production.

    Non-production: accounts without an env password fall back to
    username-as-password dev credentials (with a one-time loud warning).
    """
    global _users_cache, _dev_warned
    if _users_cache is not None:
        return _users_cache
    users = {}
    for username, env_key, role in _USER_SPECS:
        pw = os.getenv(env_key)
        if pw:
            users[username] = {"username": username, "password_hash": hash_password(pw), "role": role}
        elif not IS_PRODUCTION:
            users[username] = {"username": username, "password_hash": hash_password(username), "role": role}
            if not _dev_warned:
                logger.warning(
                    "Dev-only default accounts are enabled (username-as-password). "
                    "Set AGGREGATOR_ADMIN_PASSWORD / AGGREGATOR_OPERATOR_PASSWORD / "
                    "AGGREGATOR_VIEWER_PASSWORD to override; defaults never exist in production."
                )
                _dev_warned = True
        # production + unset password -> account does not exist (fail closed)
    _users_cache = users
    return users


def reset_users_cache():
    global _users_cache
    _users_cache = None


# Precomputed dummy hash so authenticate() always runs a verify (timing).
_DUMMY_HASH = None


def _dummy_hash() -> str:
    global _DUMMY_HASH
    if _DUMMY_HASH is None:
        _DUMMY_HASH = hash_password("dummy-password-for-timing-equalization")
    return _DUMMY_HASH


def authenticate(username: str, password: str):
    users = get_users()
    u = users.get(username)
    # Always verify (against a dummy hash for unknown users) to blunt
    # username-enumeration timing attacks.
    ok = verify_password(password, u["password_hash"] if u else _dummy_hash())
    if not u or not ok:
        return None
    return u


def issue_tokens(username: str):
    u = get_users()[username]
    return create_access_token(username, u["role"]), create_refresh_token(username)


def decode_access_token(token: str) -> dict:
    """Decode + verify an *access* token. Raises on bad signature/expiry/type."""
    payload = decode_token(token)
    if payload.get("type") != "access":
        raise ValueError("not an access token")
    return payload


def get_role_from_token(token: str) -> str:
    """Authoritative role from the user store (not the token payload)."""
    payload = decode_access_token(token)
    user = get_users().get(payload.get("sub"))
    if user is None:
        raise ValueError("unknown token subject")
    return user["role"]


def get_subject_from_token(token: str) -> str:
    payload = decode_access_token(token)
    if payload.get("sub") not in get_users():
        raise ValueError("unknown token subject")
    return payload.get("sub")


# ---------------------------------------------------------------------------
# Server-side refresh-token session management
# ---------------------------------------------------------------------------

async def create_session(username: str, jti: str, family_id: str, expires_at: datetime):
    """Persist a new refresh-token session row."""
    async with db.SessionLocal() as s:
        s.add(Session(
            jti=jti,
            username=username,
            family_id=family_id,
            created_at=datetime.now(UTC),
            expires_at=expires_at,
        ))
        await s.commit()


async def get_session(jti: str):
    """Return the session row for a refresh-token JTI, or None."""
    async with db.SessionLocal() as s:
        res = await s.execute(select(Session).where(Session.jti == jti))
        return res.scalars().first()


async def revoke_session(jti: str):
    """Revoke a single refresh-token session."""
    async with db.SessionLocal() as s:
        res = await s.execute(select(Session).where(Session.jti == jti))
        row = res.scalars().first()
        if row is not None and row.revoked_at is None:
            row.revoked_at = datetime.now(UTC)
            await s.commit()
            return True
        return False


async def revoke_family(family_id: str):
    """Revoke every session in a refresh-token family (used on reuse detection)."""
    async with db.SessionLocal() as s:
        res = await s.execute(select(Session).where(Session.family_id == family_id))
        rows = res.scalars().all()
        now = datetime.now(UTC)
        count = 0
        for row in rows:
            if row.revoked_at is None:
                row.revoked_at = now
                count += 1
        if count:
            await s.commit()
        return count


async def rotate_session(old_jti: str, new_jti: str, new_family_id: str, new_expires_at: datetime, username: str):
    """Rotate a refresh token: mark the old session as replaced, create the new one.

    The old session's `replaced_by` is set to the new JTI, and the new
    session's `replaced_from` points back. This preserves the rotation chain
    for audit and reuse detection.
    """
    async with db.SessionLocal() as s:
        res = await s.execute(select(Session).where(Session.jti == old_jti))
        old = res.scalars().first()
        if old is not None and old.replaced_by is None:
            old.replaced_by = new_jti
            old.revoked_at = datetime.now(UTC)
        s.add(Session(
            jti=new_jti,
            username=username,
            family_id=new_family_id,
            created_at=datetime.now(UTC),
            expires_at=new_expires_at,
            replaced_from=old_jti,
        ))
        await s.commit()


async def is_session_valid(jti: str) -> bool:
    """True if the session exists, is not revoked, and is not expired."""
    row = await get_session(jti)
    if row is None:
        return False
    if row.revoked_at is not None:
        return False
    if row.expires_at < datetime.now(UTC):
        return False
    return True
