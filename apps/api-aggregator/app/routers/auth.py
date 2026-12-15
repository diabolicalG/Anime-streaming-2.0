import logging
import time
from collections import defaultdict

import redis.asyncio as redis_async
from fastapi import APIRouter, HTTPException, Request

from ..auth import authenticate, decode_token, get_users, issue_tokens
from ..config import REDIS_URL
from ..schemas import LoginRequest, RefreshRequest
from ..security import create_access_token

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
    access, refresh = issue_tokens(body.username)
    return {"accessToken": access, "refreshToken": refresh, "tokenType": "bearer"}


@router.post("/refresh")
async def refresh(body: RefreshRequest):
    # Token in the request BODY (never the query string, which ends up in logs).
    try:
        payload = decode_token(body.refreshToken)
        if payload.get("type") != "refresh":
            raise ValueError("not refresh")
        username = payload.get("sub")
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid refresh token") from None
    users = get_users()
    if username not in users:
        raise HTTPException(status_code=401, detail="Unknown user")
    u = users[username]
    access = create_access_token(username, u["role"])
    return {"accessToken": access, "tokenType": "bearer"}
