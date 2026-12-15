import time
from collections import defaultdict

from fastapi import APIRouter, HTTPException, Request

from ..schemas import LoginRequest, RefreshRequest
from ..auth import authenticate, issue_tokens, decode_token, get_users
from ..security import create_access_token

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Lightweight in-memory login throttling: >=5 failures / 5 min per
# (username, client IP) -> 429. Reset on success. (Single-process; the
# platform runs as one instance.)
_failures: dict = defaultdict(list)
_MAX_FAILS = 5
_WINDOW_SECONDS = 300


def _throttled(key: str) -> bool:
    now = time.time()
    hits = [t for t in _failures.get(key, []) if now - t < _WINDOW_SECONDS]
    _failures[key] = hits
    return len(hits) >= _MAX_FAILS


def _record_failure(key: str):
    _failures[key].append(time.time())


@router.post("/login")
async def login(body: LoginRequest, request: Request):
    key = f"{body.username}|{request.client.host if request.client else '?'}"
    if _throttled(key):
        raise HTTPException(status_code=429, detail="Too many failed login attempts; try again later")
    u = authenticate(body.username, body.password)
    if not u:
        _record_failure(key)
        raise HTTPException(status_code=401, detail="Invalid credentials")
    _failures.pop(key, None)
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
        raise HTTPException(status_code=401, detail="Invalid refresh token")
    users = get_users()
    if username not in users:
        raise HTTPException(status_code=401, detail="Unknown user")
    u = users[username]
    access = create_access_token(username, u["role"])
    return {"accessToken": access, "tokenType": "bearer"}
