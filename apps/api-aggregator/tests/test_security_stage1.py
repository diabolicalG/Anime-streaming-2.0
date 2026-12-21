"""Stage 1 security tests: production config, default accounts, RBAC,
secret encryption/non-exposure, redaction, CORS, restricted DB role."""
import os
import subprocess
import sys
from pathlib import Path

import pytest

SERVICE_ROOT = Path(__file__).resolve().parent.parent

STRONG = {
    "AGGREGATOR_SECRET_KEY": "prod-encryption-secret-0123456789abcdef0123",
    "JWT_SECRET": "prod-jwt-signing-secret-0123456789abcdef01",
    "AGGREGATOR_DB_PASSWORD": "prod-db-role-password-012345",
    "AGGREGATOR_ADMIN_PASSWORD": "ProdAdminPassword123!",
    "CORS_ALLOW_ORIGINS": "https://app.example.com",
    "DATABASE_URL": "postgresql://bootstrap:bootstrap@localhost:5432/appdb?schema=public",
    "AGGREGATOR_PORT": "0",
    # Empty wins over any local .env value (dotenv never overrides existing env)
    "AGGREGATOR_ALLOW_PRIVILEGED_DB_FALLBACK": "",
}


def _run_prod(code: str, extra_env: dict, drop=()):
    env = {"PATH": os.environ.get("PATH", ""), "NODE_ENV": "production"}
    env.update(STRONG)
    env.update(extra_env)
    for k in drop:
        # Empty string simulates "unset" while winning over the local .env
        # (dotenv never overrides variables already present in the environment).
        env[k] = ""
    return subprocess.run(
        [sys.executable, "-c", code],
        cwd=str(SERVICE_ROOT), env=env, capture_output=True, text=True, timeout=60,
    )


# ---------------------------------------------------------------- production config

def test_production_rejects_missing_secrets():
    r = _run_prod("import main", {}, drop=("AGGREGATOR_SECRET_KEY", "JWT_SECRET", "AGGREGATOR_DB_PASSWORD"))
    assert r.returncode != 0
    assert "AGGREGATOR_SECRET_KEY" in (r.stderr + r.stdout)


def test_production_rejects_weak_and_placeholder_secrets():
    r = _run_prod("import main", {"AGGREGATOR_SECRET_KEY": "short"})
    assert r.returncode != 0
    r2 = _run_prod("import main", {"JWT_SECRET": "dev-jwt-secret-change-in-production"})
    assert r2.returncode != 0
    r3 = _run_prod("import main", {"AGGREGATOR_SECRET_KEY": STRONG["JWT_SECRET"]})
    assert r3.returncode != 0  # identical secrets rejected


def test_production_requires_database_url_and_cors():
    r = _run_prod("import main", {}, drop=("DATABASE_URL",))
    assert r.returncode != 0 and "DATABASE_URL" in (r.stderr + r.stdout)
    r2 = _run_prod("import main", {}, drop=("CORS_ALLOW_ORIGINS",))
    assert r2.returncode != 0 and "CORS_ALLOW_ORIGINS" in (r2.stderr + r2.stdout)


def test_production_imports_with_strong_config():
    r = _run_prod("import main; print('ok')", {})
    assert r.returncode == 0, r.stderr[-500:]


# ---------------------------------------------------------------- default accounts

def test_production_has_no_default_accounts():
    code = (
        "import app.auth as a;"
        "assert a.authenticate('admin', 'admin') is None;"
        "assert a.authenticate('operator', 'operator') is None;"
        "assert a.authenticate('viewer', 'viewer') is None;"
        "print('no-defaults')"
    )
    r = _run_prod(code, {})
    assert r.returncode == 0 and "no-defaults" in r.stdout, r.stderr[-500:]


def test_production_env_password_enables_account():
    code = (
        "import app.auth as a;"
        "assert a.authenticate('admin', 'ProdAdminPassword123!') is not None;"
        "assert a.authenticate('admin', 'admin') is None;"
        "print('env-account-ok')"
    )
    r = _run_prod(code, {})
    assert r.returncode == 0 and "env-account-ok" in r.stdout, r.stderr[-500:]


# ---------------------------------------------------------------- RBAC (HTTP layer)

class _FakeRegistry:
    circuit_breakers = {}

    async def list_providers(self):
        return [{"id": "p1", "name": "P1", "protocol": "rest", "base_url": "http://x", "baseUrl": "http://x",
                 "auth_type": "none", "authType": "none", "capabilities": [], "priority": 1, "enabled": True,
                 "health": {"status": "healthy", "lastChecked": None, "latencyMs": 1, "consecutiveFailures": 0},
                 "circuitBreaker": {"state": "closed"}, "config": {}}]

    async def get_provider(self, pid):
        return (await self.list_providers())[0] if pid == "p1" else None

    async def create_provider(self, data, actor=None):
        return {"id": data["id"], "created": True}

    async def update_provider(self, pid, data, actor=None):
        return {"id": pid, "updated": True}

    async def delete_provider(self, pid, actor=None):
        return True

    async def store_secret(self, pid, key, value, actor=None):
        return True

    async def get_secret(self, pid, key):
        return "s3cr3t-value-must-never-leak"


class _FakeEngine:
    async def aggregate(self, req):
        return {"data": {}, "sources": [], "aggregatedAt": "2026-01-01T00:00:00+00:00", "degraded": False, "errors": []}


@pytest.fixture(scope="module")
def client():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from app.routers import aggregate, auth, health, providers, sync

    providers.set_registry(_FakeRegistry())
    aggregate.set_engine(_FakeEngine())
    app = FastAPI()
    app.include_router(auth.router)
    app.include_router(providers.router)
    app.include_router(aggregate.router)
    app.include_router(health.router)
    app.include_router(sync.router)
    return TestClient(app, raise_server_exceptions=False)


def _token(username):
    # Dev accounts (NODE_ENV=test in conftest): username-as-password.
    from app.auth import issue_tokens
    access, refresh = issue_tokens(username)
    return access, refresh


def _hdr(token):
    return {"Authorization": f"Bearer {token}"}


def test_management_endpoints_require_auth(client):
    assert client.get("/api/providers").status_code == 401
    assert client.get("/api/providers/p1").status_code == 401
    assert client.get("/api/health").status_code == 401
    assert client.get("/api/metrics").status_code == 401
    assert client.get("/api/routes").status_code == 401
    assert client.get("/api/sync/status").status_code == 401
    r = client.post("/api/aggregate", json={"providerIds": ["p1"]})
    assert r.status_code == 401
    r = client.post("/api/providers", json={"id": "x", "name": "X", "baseUrl": "http://y"})
    assert r.status_code == 401


def test_role_based_authorization(client):
    viewer, _ = _token("viewer")
    operator, _ = _token("operator")
    admin, _ = _token("admin")

    assert client.get("/api/providers", headers=_hdr(viewer)).status_code == 200
    assert client.post("/api/aggregate", json={"providerIds": ["p1"]}, headers=_hdr(viewer)).status_code == 200

    body = {"id": "np", "name": "NP", "baseUrl": "http://y"}
    assert client.post("/api/providers", json=body, headers=_hdr(viewer)).status_code == 403
    assert client.post("/api/providers", json=body, headers=_hdr(operator)).status_code == 403
    assert client.post("/api/providers", json=body, headers=_hdr(admin)).status_code == 200

    assert client.put("/api/providers/p1", json={"name": "new"}, headers=_hdr(viewer)).status_code == 403
    assert client.put("/api/providers/p1", json={"name": "new"}, headers=_hdr(operator)).status_code == 200

    assert client.delete("/api/providers/p1", headers=_hdr(operator)).status_code == 403
    assert client.post("/api/providers/p1/secret", json={"keyName": "k", "value": "v"}, headers=_hdr(viewer)).status_code == 403


def test_refresh_token_cannot_be_used_as_access(client):
    _, refresh = _token("viewer")
    assert client.get("/api/providers", headers=_hdr(refresh)).status_code == 401
    # forged token (wrong signing secret) also rejected
    forged = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhZG1pbiIsInJvbGUiOiJhZG1pbiIsInR5cGUiOiJhY2Nlc3MifQ.invalid"
    assert client.get("/api/providers", headers=_hdr(forged)).status_code == 401


def test_refresh_via_body_issues_access_token(client):
    import app.db as dbmod
    from unittest.mock import patch
    from datetime import UTC, timedelta
    import uuid, asyncio, jwt
    from app.config import JWT_SECRET, JWT_ALGORITHM

    _, refresh = _token("operator")
    payload = jwt.decode(refresh, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    jti = payload["jti"]
    family = payload["family"]

    session_rows = {}

    class FakeSession:
        async def __aenter__(self):
            return self
        async def __aexit__(self, *a):
            return False
        async def execute(self, stmt):
            from sqlalchemy.sql import Select
            if isinstance(stmt, Select):
                try:
                    compiled = stmt.compile()
                    params = compiled.params
                except Exception:
                    params = {}
                for key, val in params.items():
                    if "jti" in key.lower() and isinstance(val, str):
                        row = session_rows.get(val)
                        return _FakeResult([row] if row else [])
                for key, val in params.items():
                    if "family" in key.lower() and isinstance(val, str):
                        rows = [s for s in session_rows.values() if s.family_id == val]
                        return _FakeResult(rows)
            return _FakeResult([])
        async def scalar(self, stmt):
            result = await self.execute(stmt)
            rows = result.scalars().all()
            return rows[0] if rows else None
        def add(self, obj):
            if hasattr(obj, 'jti'):
                session_rows[obj.jti] = obj
        async def commit(self):
            pass
        async def refresh(self, obj):
            pass
        async def rollback(self):
            pass

    class _FakeResult:
        def __init__(self, rows):
            self._rows = rows
        def scalars(self):
            class SR:
                def __init__(self, items):
                    self._items = items
                def all(self):
                    return list(self._items)
                def first(self):
                    return self._items[0] if self._items else None
            return SR(self._rows)

    from app.models import Session as SessionModel
    session_rows[jti] = SessionModel(
        jti=jti, username="operator", family_id=family,
        created_at=__import__("datetime").datetime.now(UTC),
        expires_at=__import__("datetime").datetime.now(UTC) + timedelta(days=7),
    )

    fake_session = FakeSession()
    with patch.object(dbmod, "SessionLocal", lambda: fake_session):
        r = client.post("/api/auth/refresh", json={"refreshToken": refresh})
    assert r.status_code == 200, r.text
    assert r.json()["accessToken"]
    assert client.get("/api/providers", headers=_hdr(r.json()["accessToken"])).status_code == 200


# ---------------------------------------------------------------- secrets

def test_secret_encryption_roundtrip():
    from app.security import decrypt_secret, encrypt_secret
    ct = encrypt_secret("super-secret-value")
    assert "super-secret-value" not in ct
    assert decrypt_secret(ct) == "super-secret-value"
    with pytest.raises(Exception):
        decrypt_secret(ct[:-2] + "xx")


def test_secret_endpoint_never_returns_value(client):
    admin, _ = _token("admin")
    r = client.get("/api/providers/p1/secret/api_key", headers=_hdr(admin))
    assert r.status_code == 200
    assert r.json() == {"keyName": "api_key", "hasValue": True}
    assert "s3cr3t-value-must-never-leak" not in r.text


def test_redact_strips_url_credentials():
    from app.security import redact
    out = redact("connect failed: postgresql://warren:hunter2@localhost:5432/mydb refused")
    assert "hunter2" not in out and "***@" in out
    assert redact("http://user:pass@host/path") == "http://***@host/path"


@pytest.mark.asyncio
async def test_aggregator_errors_are_redacted():
    from app.aggregator import AggregationEngine

    class Reg:
        circuit_breakers = {}
        async def get_provider(self, pid):
            return {"id": pid, "enabled": True, "priority": 1, "base_url": "http://x", "protocol": "rest", "config": {}}
        async def list_providers(self):
            return [await self.get_provider("a")]
        async def get_secrets(self, pid):
            return {}
        async def update_health(self, *a, **k):
            return None

    eng = AggregationEngine(Reg())

    async def boom(record, path, params, timeout_ms):
        raise RuntimeError("fetch failed http://svcuser:s3cr3t@internal:9999/x")

    eng._call_provider = boom
    res = await eng.aggregate({"providerIds": ["a"], "strategy": "union", "allowPartial": True, "path": "/"})
    assert "s3cr3t" not in str(res)


# ---------------------------------------------------------------- CORS

def test_cors_allowlist(client):
    from fastapi import FastAPI
    from fastapi.middleware.cors import CORSMiddleware
    from fastapi.testclient import TestClient

    from app.config import CORS_ALLOW_ORIGINS

    app = FastAPI()
    app.add_middleware(CORSMiddleware, allow_origins=CORS_ALLOW_ORIGINS,
                       allow_credentials=True, allow_methods=["GET"], allow_headers=["Authorization"])
    c = TestClient(app, raise_server_exceptions=False)

    @app.get("/x")
    async def x():
        return {"ok": True}

    trusted = CORS_ALLOW_ORIGINS[0]
    r = c.get("/x", headers={"Origin": trusted})
    assert r.headers.get("access-control-allow-origin") == trusted
    r2 = c.get("/x", headers={"Origin": "https://evil.example.com"})
    assert r2.headers.get("access-control-allow-origin") != "https://evil.example.com"


# ---------------------------------------------------------------- restricted DB role

def test_role_grants_are_least_privilege():
    from app.db import role_grant_statements
    stmts = role_grant_statements("api_aggregator", "api_aggregator_role", "mydb")
    joined = " ".join(stmts).upper()
    assert "ALL PRIVILEGES" not in joined
    assert "PUBLIC" not in joined
    assert "SUPERUSER" not in joined
    assert "API_AGGREGATOR.PROVIDERS" in joined
    assert "GRANT CONNECT ON DATABASE MYDB" in joined


def test_restricted_url_swaps_credentials():
    from urllib.parse import urlsplit

    from app.db import _restricted_url
    u = _restricted_url("postgresql+asyncpg://warren:p%40ss@localhost:5432/mydb", "api_aggregator_role", "rolepw")
    parts = urlsplit(u)
    assert parts.username == "api_aggregator_role" and parts.password == "rolepw"
    assert parts.hostname == "localhost" and parts.port == 5432


@pytest.mark.asyncio
async def test_restricted_role_operational_when_privileged_db_available():
    """End-to-end: when DATABASE_URL's user can create roles (CI superuser),
    init_db() must bind runtime access to the restricted role, which can use
    aggregator tables but cannot touch the backend's public schema.
    Locally (bootstrap user lacks CREATEROLE) this skips with a reason."""
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import create_async_engine

    import app.db as db
    from app.config import AGGREGATOR_SCHEMA, ASYNC_DATABASE_URL, DB_ROLE

    if not ASYNC_DATABASE_URL:
        pytest.skip("no DATABASE_URL configured")
    probe = create_async_engine(ASYNC_DATABASE_URL)
    try:
        async with probe.connect() as conn:
            priv = await conn.scalar(text(
                "SELECT rolsuper OR rolcreaterole FROM pg_roles WHERE rolname = current_user"))
    except Exception as e:
        pytest.skip(f"bootstrap DB unreachable ({type(e).__name__})")
    finally:
        await probe.dispose()
    if not priv:
        pytest.skip("bootstrap user lacks SUPERUSER/CREATEROLE locally; "
                    "restricted-role provisioning is verified where the DB user is privileged (CI)")

    await db.init_db()
    assert db.SessionLocal is not None
    async with db.SessionLocal() as s:
        current = await s.scalar(text("SELECT current_user"))
        assert current == DB_ROLE
        await s.execute(text(f"SELECT 1 FROM {AGGREGATOR_SCHEMA}.providers LIMIT 1"))
        with pytest.raises(Exception) as ei:
            await s.execute(text('SELECT 1 FROM public."SyncJob" LIMIT 1'))
        assert "permission denied" in str(ei.value).lower()
