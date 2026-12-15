"""Tests for the post-Stage-3 limitation fixes:

1. CookieSessionAdapter sign-in retry after interval (no permanent latch)
2. Circuit-breaker persistence + rehydration on restart
3. Redis-backed login throttling (+ in-memory fallback)
4. Dev-only privileged DB fallback (hard-rejected in production)
"""
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

SERVICE_ROOT = Path(__file__).resolve().parent.parent


# ---------------------------------------------------------------- 1. sign-in retry

def _cookie_adapter(retry_seconds):
    from app.adapters.base import CookieSessionAdapter

    provider = {
        "id": "p", "name": "p", "protocol": "cookie",
        "base_url": "http://example.com", "baseUrl": "http://example.com",
        "auth_type": "none", "authType": "none", "capabilities": [],
        "priority": 5, "enabled": True,
        "config": {"login_path": "/login", "sign_in_retry_interval_seconds": retry_seconds},
        "secrets": {"username": "u", "password": "pw"},
    }
    return CookieSessionAdapter(provider)


@pytest.mark.asyncio
async def test_signin_retries_after_interval_expires():
    login_calls = 0

    async def handler(request: httpx.Request):
        nonlocal login_calls
        if request.url.path == "/login":
            login_calls += 1
            if login_calls == 1:
                return httpx.Response(401)  # first sign-in fails
            return httpx.Response(200, headers={"set-cookie": "session=good"})
        if request.headers.get("cookie") == "session=good":
            return httpx.Response(200, json={"ok": True})
        return httpx.Response(401)

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    adapter = _cookie_adapter(retry_seconds=0)
    adapter._client = client
    try:
        r1 = await adapter.fetch("/api")
        assert r1["status"] == 401  # sign-in failed, no session
        r2 = await adapter.fetch("/api")  # interval 0 -> retry allowed
        assert r2["status"] == 200
        assert login_calls == 2
    finally:
        await adapter.aclose()
        await client.aclose()


@pytest.mark.asyncio
async def test_signin_backoff_within_interval():
    login_calls = 0

    async def handler(request: httpx.Request):
        nonlocal login_calls
        if request.url.path == "/login":
            login_calls += 1
            return httpx.Response(401)
        return httpx.Response(401)

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    adapter = _cookie_adapter(retry_seconds=3600)
    adapter._client = client
    try:
        await adapter.fetch("/api")
        await adapter.fetch("/api")
        await adapter.fetch("/api")
        assert login_calls == 1  # backed off; no login hammering
    finally:
        await adapter.aclose()
        await client.aclose()


# ---------------------------------------------------------------- 2. CB persistence

def test_cb_tracks_wall_clock_open_time():
    from app.circuit_breaker import CircuitBreaker

    cb = CircuitBreaker(failure_threshold=2, cooldown_seconds=30)
    cb.record_failure()
    assert cb.opened_at_wall is None
    cb.record_failure()
    assert cb.state == "open"
    assert cb.opened_at_wall is not None
    assert abs(time.time() - cb.opened_at_wall) < 5
    cb.record_success()
    assert cb.opened_at_wall is None


def _row(pid="p", failures=0, state="unknown", opened_at=None):
    return SimpleNamespace(
        id=pid, name=pid, protocol="rest", base_url="http://x",
        auth_type="none", capabilities=[], priority=5, enabled=True,
        health_status="unhealthy", last_checked=None, latency_ms=None,
        consecutive_failures=failures, circuit_state=state,
        circuit_opened_at=opened_at, config={},
    )


def test_to_record_rehydrates_open_breaker_within_cooldown():
    from app.config import CIRCUIT_COOLDOWN_SECONDS
    from app.registry import Registry

    reg = Registry()
    row = _row(failures=5, state="open", opened_at=datetime.utcnow() - timedelta(seconds=1))
    rec = reg._to_record(row)
    cb = reg.circuit_breakers["p"]
    assert cb.consecutive_failures == 5
    assert cb.state == "open"
    assert cb.opened_at is not None
    assert cb.allow_request() is False  # still cooling down


def test_to_record_expired_open_breaker_not_reopened():
    from app.registry import Registry

    reg = Registry()
    row = _row(failures=5, state="open", opened_at=datetime.utcnow() - timedelta(seconds=3600))
    reg._to_record(row)
    cb = reg.circuit_breakers["p"]
    assert cb.consecutive_failures == 5
    assert cb.state == "closed"  # cooldown long past; probe allowed on next call
    assert cb.allow_request() is True


def test_to_record_does_not_overwrite_live_breaker_state():
    from app.registry import Registry

    reg = Registry()
    cb = reg._cb("p")
    cb.record_success()
    cb.record_failure()
    assert cb.consecutive_failures == 1
    row = _row(failures=5, state="open", opened_at=datetime.utcnow())
    reg._to_record(row)
    # live counter is non-zero -> no re-seeding
    assert cb.consecutive_failures == 1


# ---------------------------------------------------------------- 3. Redis throttle

class _FakeRedis:
    def __init__(self):
        self.store: dict = {}
        self.expires: dict = {}

    async def get(self, key):
        return self.store.get(key)

    async def incr(self, key):
        self.store[key] = int(self.store.get(key, 0)) + 1
        return self.store[key]

    async def expire(self, key, seconds):
        self.expires[key] = seconds
        return True

    async def delete(self, key):
        self.store.pop(key, None)
        return 1


class _BrokenRedis:
    async def get(self, key):
        raise ConnectionError("redis down")

    async def incr(self, key):
        raise ConnectionError("redis down")

    async def expire(self, key, seconds):
        raise ConnectionError("redis down")

    async def delete(self, key):
        raise ConnectionError("redis down")


@pytest.mark.asyncio
async def test_login_throttle_redis_backed(monkeypatch):
    import app.routers.auth as auth_router

    auth_router._redis = _FakeRedis()
    auth_router._failures.clear()
    auth_router._redis_warned = False
    key = "victim|127.0.0.1"
    assert await auth_router._throttled(key) is False
    for _ in range(4):
        await auth_router._record_failure(key)
    assert await auth_router._throttled(key) is False
    await auth_router._record_failure(key)
    assert await auth_router._throttled(key) is True
    await auth_router._clear_failures(key)
    assert await auth_router._throttled(key) is False


@pytest.mark.asyncio
async def test_login_throttle_inmemory_fallback(monkeypatch):
    import app.routers.auth as auth_router

    auth_router._redis = _BrokenRedis()
    auth_router._failures.clear()
    auth_router._redis_warned = False
    key = "victim2|127.0.0.1"
    for _ in range(5):
        await auth_router._record_failure(key)
    assert await auth_router._throttled(key) is True
    await auth_router._clear_failures(key)
    assert await auth_router._throttled(key) is False
    auth_router._redis = None


# ---------------------------------------------------------------- 4. dev DB fallback

def test_fallback_gate_dev_only(monkeypatch):
    import app.db as db

    monkeypatch.setattr(db, "IS_PRODUCTION", False)
    monkeypatch.setattr(db, "ALLOW_PRIVILEGED_DB_FALLBACK", True)
    assert db._fallback_allowed() is True

    monkeypatch.setattr(db, "IS_PRODUCTION", True)
    assert db._fallback_allowed() is False

    monkeypatch.setattr(db, "IS_PRODUCTION", False)
    monkeypatch.setattr(db, "ALLOW_PRIVILEGED_DB_FALLBACK", False)
    assert db._fallback_allowed() is False


def test_production_rejects_privileged_fallback_flag():
    env = {
        "PATH": os.environ.get("PATH", ""),
        "NODE_ENV": "production",
        "AGGREGATOR_PORT": "0",
        "DATABASE_URL": "postgresql://u:p@localhost:5432/db",
        "AGGREGATOR_SECRET_KEY": "prod-encryption-secret-0123456789abcdef0123",
        "JWT_SECRET": "prod-jwt-signing-secret-0123456789abcdef01",
        "AGGREGATOR_DB_PASSWORD": "prod-db-role-password-012345",
        "AGGREGATOR_ADMIN_PASSWORD": "ProdAdminPassword123!",
        "CORS_ALLOW_ORIGINS": "https://app.example.com",
        "AGGREGATOR_ALLOW_PRIVILEGED_DB_FALLBACK": "1",
    }
    r = subprocess.run(
        [sys.executable, "-c", "import main"],
        cwd=str(SERVICE_ROOT), env=env, capture_output=True, text=True, timeout=60,
    )
    assert r.returncode != 0
    assert "AGGREGATOR_ALLOW_PRIVILEGED_DB_FALLBACK" in (r.stderr + r.stdout)

