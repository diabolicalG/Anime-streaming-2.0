import logging
import time
import uuid
from collections import defaultdict
from datetime import UTC, datetime, timedelta

import redis.asyncio as redis_async
from fastapi import APIRouter, HTTPException, Request

from ..auth import (
    authenticate,
    create_session,
    get_session,
    get_users,
    issue_tokens,
    is_session_valid,
    revoke_family,
    revoke_session,
    rotate_session,
)
from ..config import REDIS_URL, REFRESH_TOKEN_DAYS
from ..schemas import LoginRequest, RefreshRequest
from ..security import create_access_token, create_refresh_token, decode_refresh_token

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/auth", tags=["auth"])

# Login throttling: >=5 failures / 5 min per (username, client IP) -> 429.
# Backed by Redis (shared across instances); falls back to in-memory with a
# loud one-time warning if Redis is unavailable.
_MAX_FAILS = 5
_WINDOW_SECONDS = 300

_redis = None
_redis_warned = False
_failures: dict = defaultdict(list)


def _get_redis():
    global _redis
    if _redis is None:
        _redis = redis_async.from_url(REDIS_URL, decode_responses=True)
    return _redis


def _warn_redis_unavailable():
    global _redis_warned
    if not _redis_warned:
        _redis_warned = True
        logger.warning("Redis unavailable for login throttling; falling back to in-memory counters (per-process)")


def _throttled_mem(key: str) -> bool:
    now = time.time()
    hits = [t for t in _failures.get(key, []) if now - t < _WINDOW_SECONDS]
    _failures[key] = hits
    return len(hits) >= _MAX_FAILS


def _record_failure_mem(key: str):
    _failures[key].append(time.time())


async def _throttled(key: str) -> bool:
    try:
        val = await _get_redis().get(f"authfail:{key}")
        return val is not None and int(val) >= _MAX_FAILS
    except Exception:
        _warn_redis_unavailable()
        return _throttled_mem(key)


async def _record_failure(key: str):
    try:
        n = await _get_redis().incr(f"authfail:{key}")
        if n == 1:
            await _get_redis().expire(f"authfail:{key}", _WINDOW_SECONDS)
    except Exception:
        _warn_redis_unavailable()
        _record_failure_mem(key)


async def _clear_failures(key: str):
    _failures.pop(key, None)
    try:
        await _get_redis().delete(f"authfail:{key}")
    except Exception:
        _warn_redis_unavailable()


@router.post("/login")
async def login(body: LoginRequest, request: Request):
    key = f"{body.username}|{request.client.host if request.client else '?'}"
    if await _throttled(key):
        raise HTTPException(status_code=429, detail="Too many failed login attempts; try again later")
    u = authenticate(body.username, body.password)
    if not u:
        await _record_failure(key)
        raise HTTPException(status_code=401, detail="Invalid credentials")
    await _clear_failures(key)

    # Create a new refresh-token family on each interactive login.
    refresh_jti = str(uuid.uuid4())
    family_id = refresh_jti
    expires_at = datetime.now(UTC) + timedelta(days=REFRESH_TOKEN_DAYS)
    access = create_access_token(body.username, u["role"])
    refresh = create_refresh_token(body.username, family_id=family_id)
    await create_session(body.username, refresh_jti, family_id, expires_at)
    return {"accessToken": access, "refreshToken": refresh, "tokenType": "bearer"}


@router.post("/refresh")
async def refresh(body: RefreshRequest):
    # Token in the request BODY (never the query string, which ends up in logs).
    try:
        payload = decode_refresh_token(body.refreshToken)
        username = payload.get("sub")
        jti = payload.get("jti")
        family_id = payload.get("family")
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid refresh token") from None

    if not username or not jti or not family_id:
        raise HTTPException(status_code=401, detail="Invalid refresh token")

    users = get_users()
    if username not in users:
        raise HTTPException(status_code=401, detail="Unknown user")
    u = users[username]

    # Server-side session validation: the refresh token must correspond to a
    # valid (non-revoked, non-expired) session row.
    if not await is_session_valid(jti):
        # Reuse detection: if the token was already rotated (replaced_by set)
        # or is otherwise invalid, revoke the entire family to neutralize
        # replay of any token from this family.
        session = await get_session(jti)
        if session is not None and session.replaced_by is not None:
            # Token reuse detected: revoke the whole family.
            await revoke_family(family_id)
        raise HTTPException(status_code=401, detail="Refresh token revoked or expired")

    # Rotate: mark the current session as replaced and issue a new one.
    new_jti = str(uuid.uuid4())
    new_expires_at = datetime.now(UTC) + timedelta(days=REFRESH_TOKEN_DAYS)
    await rotate_session(jti, new_jti, family_id, new_expires_at, username)
    access = create_access_token(username, u["role"])
    refresh = create_refresh_token(username, family_id=family_id)
    return {"accessToken": access, "refreshToken": refresh, "tokenType": "bearer"}


@router.post("/logout")
async def logout(body: RefreshRequest, request: Request):
    """Revoke the refresh-token session, invalidating it and its family chain."""
    try:
        payload = decode_refresh_token(body.refreshToken)
        jti = payload.get("jti")
        family_id = payload.get("family")
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid refresh token") from None

    if jti:
        await revoke_session(jti)
    if family_id:
        # Revoke any remaining active tokens in the family (logout ends all
        # rotated descendants too).
        await revoke_family(family_id)
    return {"success": True}
