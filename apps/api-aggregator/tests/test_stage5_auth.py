"""Stage 5: authentication, authorization, and outbound security tests.

Covers: refresh-token rotation/revocation/reuse/logout, expired tokens,
role-based authorization boundaries, SSRF (private IPs, loopback, metadata,
redirects, trusted allowlist), and production config validation.
"""
import asyncio
import os
import uuid
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.ssrf import validate_url, validate_redirect


# ---------------------------------------------------------------------------
# SSRF tests (no DB needed)
# ---------------------------------------------------------------------------

def test_ssrf_blocks_loopback():
    with pytest.raises(ValueError, match="Private/internal destination blocked"):
        validate_url("http://127.0.0.1:8000/")


def test_ssrf_blocks_localhost():
    with pytest.raises(ValueError, match="metadata|Private/internal"):
        validate_url("http://localhost:3000/")


def test_ssrf_blocks_private_ranges():
    for url in ("http://10.0.0.1/", "http://172.16.0.1/", "http://192.168.1.1/"):
        with pytest.raises(ValueError):
            validate_url(url)


def test_ssrf_blocks_link_local_metadata():
    with pytest.raises(ValueError, match="metadata"):
        validate_url("http://169.254.169.254/latest/meta-data/")


def test_ssrf_blocks_ipv6_loopback():
    with pytest.raises(ValueError):
        validate_url("http://[::1]/")


def test_ssrf_blocks_unsupported_scheme():
    with pytest.raises(ValueError, match="Unsupported scheme"):
        validate_url("ftp://example.com/")


def test_ssrf_blocks_credentials_in_url():
    with pytest.raises(ValueError, match="Credentials"):
        validate_url("http://user:pass@example.com/")


def test_ssrf_blocks_fragment():
    with pytest.raises(ValueError, match="Fragments"):
        validate_url("http://example.com/#fragment")


def test_ssrf_allows_public_https():
    assert validate_url("https://api.consumet.org/").startswith("https://")


def test_ssrf_allows_trusted_internal_host(monkeypatch):
    monkeypatch.setenv("TRUSTED_INTERNAL_HOSTS", "anime-backend,172.18.0.1")
    import importlib
    import app.ssrf as ssrf_mod
    importlib.reload(ssrf_mod)
    ssrf_mod.validate_url("http://anime-backend:8000/", trusted_internal=True)
    ssrf_mod.validate_url("http://172.18.0.1:8000/", trusted_internal=True)
    # Non-trusted private IP is blocked even with trusted_internal=True
    with pytest.raises(ValueError):
        ssrf_mod.validate_url("http://10.0.0.1/", trusted_internal=True)
    # Hostnames that aren't private IPs pass validate_url (DNS resolution
    # and connection-time validation happen in the adapter layer).


def test_ssrf_redirect_to_private_blocked():
    with pytest.raises(ValueError, match="Redirect from public host to private"):
        validate_redirect("https://api.consumet.org/", "http://127.0.0.1:8000/")


def test_ssrf_redirect_public_to_public_ok():
    assert validate_redirect("https://api.consumet.org/", "https://example.com/").startswith("https://")


# ---------------------------------------------------------------------------
# Fake DB session for session-management tests
# ---------------------------------------------------------------------------

class FakeSessionRow:
    def __init__(self, jti, username, family_id, expires_at, revoked_at=None,
                 replaced_by=None, replaced_from=None):
        self.jti = jti
        self.username = username
        self.family_id = family_id
        self.created_at = datetime.now(UTC)
        self.expires_at = expires_at
        self.revoked_at = revoked_at
        self.replaced_by = replaced_by
        self.replaced_from = replaced_from


class FakeDBSession:
    def __init__(self):
        self.sessions = {}  # jti -> FakeSessionRow
        self.committed = False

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
            # Find any jti parameter
            jti_param = None
            family_param = None
            for key, val in params.items():
                kl = key.lower()
                if isinstance(val, str):
                    if "jti" in kl:
                        jti_param = val
                    if "family" in kl:
                        family_param = val
            if jti_param is not None:
                row = self.sessions.get(jti_param)
                return _FakeResult([row] if row else [])
            if family_param is not None:
                rows = [s for s in self.sessions.values() if s.family_id == family_param]
                return _FakeResult(rows)
        return _FakeResult([])

    async def scalar(self, stmt):
        result = await self.execute(stmt)
        rows = result.scalars().all()
        return rows[0] if rows else None

    def add(self, obj):
        if hasattr(obj, 'jti'):
            self.sessions[obj.jti] = obj

    def delete(self, obj):
        if hasattr(obj, 'jti'):
            self.sessions.pop(obj.jti, None)

    async def commit(self):
        self.committed = True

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


# ---------------------------------------------------------------------------
# Session management tests
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_session_create_and_validate():
    from app.auth import create_session, get_session, is_session_valid
    session = FakeDBSession()
    with patch("app.db.SessionLocal", lambda: session):
        jti = str(uuid.uuid4())
        family = str(uuid.uuid4())
        expires = datetime.now(UTC) + timedelta(days=7)
        await create_session("admin", jti, family, expires)
        assert session.committed
        row = await get_session(jti)
        assert row is not None
        assert row.username == "admin"
        assert row.family_id == family
        assert await is_session_valid(jti) is True


@pytest.mark.asyncio
async def test_session_revoked_is_invalid():
    from app.auth import create_session, revoke_session, is_session_valid
    session = FakeDBSession()
    with patch("app.db.SessionLocal", lambda: session):
        jti = str(uuid.uuid4())
        family = str(uuid.uuid4())
        await create_session("admin", jti, family, datetime.now(UTC) + timedelta(days=7))
        assert await revoke_session(jti) is True
        assert await is_session_valid(jti) is False
        assert await revoke_session(jti) is False  # idempotent


@pytest.mark.asyncio
async def test_session_rotation_chain():
    from app.auth import create_session, rotate_session, get_session, is_session_valid
    session = FakeDBSession()
    with patch("app.db.SessionLocal", lambda: session):
        old_jti = str(uuid.uuid4())
        new_jti = str(uuid.uuid4())
        family = str(uuid.uuid4())
        expires = datetime.now(UTC) + timedelta(days=7)
        await create_session("admin", old_jti, family, expires)
        await rotate_session(old_jti, new_jti, family, expires + timedelta(days=1), "admin")
        old = await get_session(old_jti)
        new = await get_session(new_jti)
        assert old.replaced_by == new_jti
        assert old.revoked_at is not None
        assert new.replaced_from == old_jti
        assert await is_session_valid(new_jti) is True
        assert await is_session_valid(old_jti) is False


@pytest.mark.asyncio
async def test_expired_session_is_invalid():
    from app.auth import create_session, is_session_valid
    session = FakeDBSession()
    with patch("app.db.SessionLocal", lambda: session):
        jti = str(uuid.uuid4())
        await create_session("admin", jti, "fam", datetime.now(UTC) - timedelta(hours=1))
        assert await is_session_valid(jti) is False


# ---------------------------------------------------------------------------
# Auth router: rotation + revocation + reuse (TestClient)
# ---------------------------------------------------------------------------

class _FakeAuthRegistry:
    circuit_breakers = {}

    async def list_providers(self):
        return []

    async def get_provider(self, pid):
        return None

    async def create_provider(self, data, actor=None):
        return {"id": data["id"], "created": True}

    async def update_provider(self, pid, data, actor=None):
        return {"id": pid, "updated": True}

    async def delete_provider(self, pid, actor=None):
        return True

    async def store_secret(self, pid, key, value, actor=None):
        return True

    async def get_secret(self, pid, key):
        return None

    async def rotate_secret_key(self, new_key, actor=None):
        return {"reencrypted": 0}

    async def list_endpoints(self, provider_id=None):
        return []

    async def get_endpoint(self, endpoint_id):
        return None

    async def create_endpoint(self, data, actor=None):
        return {"id": data["id"]}

    async def update_endpoint(self, endpoint_id, data, actor=None):
        return {"id": endpoint_id}

    async def delete_endpoint(self, endpoint_id, actor=None):
        return True


def _make_app():
    from app.routers import auth as auth_router, providers as providers_router
    from fastapi import FastAPI

    providers_router.set_registry(_FakeAuthRegistry())
    app = FastAPI()
    app.include_router(auth_router.router)
    app.include_router(providers_router.router)
    return app


def _token(username, role="viewer"):
    from app.security import create_access_token
    return create_access_token(username, role)


def _hdr(token):
    return {"Authorization": f"Bearer {token}"}


def _build_refresh_token(username, jti, family, expires=None):
    import jwt
    from app.config import JWT_SECRET, JWT_ALGORITHM
    if expires is None:
        expires = datetime.now(UTC) + timedelta(days=7)
    payload = {"sub": username, "exp": expires, "type": "refresh",
               "jti": jti, "family": family}
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def test_refresh_rotation_issues_new_refresh_token():
    import app.db as dbmod
    from app.auth import create_session
    session = FakeDBSession()
    old_jti = str(uuid.uuid4())
    family = str(uuid.uuid4())
    expires = datetime.now(UTC) + timedelta(days=7)
    with patch.object(dbmod, "SessionLocal", lambda: session):
        asyncio.run(
            create_session("admin", old_jti, family, expires)
        )

    app = _make_app()
    client = TestClient(app, raise_server_exceptions=False)
    refresh = _build_refresh_token("admin", old_jti, family)

    with patch.object(dbmod, "SessionLocal", lambda: session):
        r = client.post("/api/auth/refresh", json={"refreshToken": refresh})
    assert r.status_code == 200, r.text
    body = r.json()
    new_refresh = body["refreshToken"]
    assert new_refresh != refresh
    from app.security import decode_refresh_token
    new_payload = decode_refresh_token(new_refresh)
    assert new_payload["jti"] != old_jti
    assert new_payload["family"] == family


def test_refresh_revoked_token_rejected():
    import app.db as dbmod
    from app.auth import create_session, revoke_session
    session = FakeDBSession()
    jti = str(uuid.uuid4())
    family = str(uuid.uuid4())
    expires = datetime.now(UTC) + timedelta(days=7)
    with patch.object(dbmod, "SessionLocal", lambda: session):
        asyncio.run(
            create_session("admin", jti, family, expires)
        )
        asyncio.run(revoke_session(jti))

    refresh = _build_refresh_token("admin", jti, family)

    app = _make_app()
    client = TestClient(app, raise_server_exceptions=False)
    with patch.object(dbmod, "SessionLocal", lambda: session):
        r = client.post("/api/auth/refresh", json={"refreshToken": refresh})
    assert r.status_code == 401


def test_refresh_reuse_revokes_family():
    import app.db as dbmod
    from app.auth import create_session, rotate_session
    session = FakeDBSession()
    jti_orig = str(uuid.uuid4())
    jti_rotated = str(uuid.uuid4())
    family = str(uuid.uuid4())
    expires = datetime.now(UTC) + timedelta(days=7)
    with patch.object(dbmod, "SessionLocal", lambda: session):
        asyncio.run(
            create_session("admin", jti_orig, family, expires)
        )
        asyncio.run(
            rotate_session(jti_orig, jti_rotated, family, expires + timedelta(days=1), "admin")
        )

    refresh = _build_refresh_token("admin", jti_orig, family)

    app = _make_app()
    client = TestClient(app, raise_server_exceptions=False)
    with patch.object(dbmod, "SessionLocal", lambda: session):
        r = client.post("/api/auth/refresh", json={"refreshToken": refresh})
    assert r.status_code == 401, r.text
    # Rotated token from same family also invalid
    refresh2 = _build_refresh_token("admin", jti_rotated, family)
    with patch.object(dbmod, "SessionLocal", lambda: session):
        r2 = client.post("/api/auth/refresh", json={"refreshToken": refresh2})
    assert r2.status_code == 401


def test_logout_revokes_session():
    import app.db as dbmod
    from app.auth import create_session, is_session_valid
    session = FakeDBSession()
    jti = str(uuid.uuid4())
    family = str(uuid.uuid4())
    expires = datetime.now(UTC) + timedelta(days=7)
    with patch.object(dbmod, "SessionLocal", lambda: session):
        asyncio.run(
            create_session("admin", jti, family, expires)
        )

    refresh = _build_refresh_token("admin", jti, family)

    app = _make_app()
    client = TestClient(app, raise_server_exceptions=False)
    with patch.object(dbmod, "SessionLocal", lambda: session):
        r = client.post("/api/auth/logout", json={"refreshToken": refresh})
    assert r.status_code == 200, r.text
    with patch.object(dbmod, "SessionLocal", lambda: session):
        assert asyncio.run(is_session_valid(jti)) is False


# ---------------------------------------------------------------------------
# Role-based authorization
# ---------------------------------------------------------------------------

def test_role_boundaries_provider_endpoints():
    from app.routers import providers as providers_router
    from fastapi import FastAPI

    providers_router.set_registry(_FakeAuthRegistry())
    app = FastAPI()
    app.include_router(providers_router.router)
    client = TestClient(app, raise_server_exceptions=False)

    viewer = _token("viewer", "viewer")
    operator = _token("operator", "operator")
    admin = _token("admin", "admin")

    # List: all authenticated roles can read
    assert client.get("/api/providers", headers=_hdr(viewer)).status_code == 200
    assert client.get("/api/providers", headers=_hdr(operator)).status_code == 200
    assert client.get("/api/providers", headers=_hdr(admin)).status_code == 200
    assert client.get("/api/providers").status_code == 401

    # Create: admin only
    assert client.post("/api/providers", json={"id": "x", "name": "X", "baseUrl": "http://y"},
                       headers=_hdr(viewer)).status_code == 403
    assert client.post("/api/providers", json={"id": "x", "name": "X", "baseUrl": "http://y"},
                       headers=_hdr(operator)).status_code == 403
    assert client.post("/api/providers", json={"id": "x", "name": "X", "baseUrl": "http://y"},
                       headers=_hdr(admin)).status_code == 200

    # Update non-sensitive: operator + admin ok, viewer forbidden
    assert client.put("/api/providers/p1", json={"name": "new"},
                      headers=_hdr(viewer)).status_code == 403
    assert client.put("/api/providers/p1", json={"name": "new"},
                      headers=_hdr(operator)).status_code == 200
    assert client.put("/api/providers/p1", json={"name": "new"},
                      headers=_hdr(admin)).status_code == 200

    # Update sensitive (baseUrl): admin only; operator forbidden
    assert client.put("/api/providers/p1", json={"baseUrl": "http://new"},
                      headers=_hdr(operator)).status_code == 403
    assert client.put("/api/providers/p1", json={"baseUrl": "http://new"},
                      headers=_hdr(admin)).status_code == 200

    # Delete: admin only
    assert client.delete("/api/providers/p1", headers=_hdr(operator)).status_code == 403
    assert client.delete("/api/providers/p1", headers=_hdr(admin)).status_code == 200

    # Secret store: admin only
    assert client.post("/api/providers/p1/secret", json={"keyName": "k", "value": "v"},
                       headers=_hdr(viewer)).status_code == 403
    assert client.post("/api/providers/p1/secret", json={"keyName": "k", "value": "v"},
                       headers=_hdr(operator)).status_code == 403
    assert client.post("/api/providers/p1/secret", json={"keyName": "k", "value": "v"},
                       headers=_hdr(admin)).status_code == 200

    # Secret get: never returns plaintext
    r = client.get("/api/providers/p1/secret/k", headers=_hdr(admin))
    assert r.status_code == 200
    assert r.json()["hasValue"] is False
    body = r.json()
    assert "value" not in body  # no plaintext secret value returned
    assert body.get("keyName") == "k"


def test_secret_rotation_admin_only():
    from app.routers import providers as providers_router
    from fastapi import FastAPI

    providers_router.set_registry(_FakeAuthRegistry())
    app = FastAPI()
    app.include_router(providers_router.router)
    client = TestClient(app, raise_server_exceptions=False)

    operator = _token("operator", "operator")
    admin = _token("admin", "admin")

    assert client.post("/api/providers/secret/rotate",
                       json={"newSecretKey": "x" * 32},
                       headers=_hdr(operator)).status_code == 403
    assert client.post("/api/providers/secret/rotate",
                       json={"newSecretKey": "short"},
                       headers=_hdr(admin)).status_code == 400
    assert client.post("/api/providers/secret/rotate",
                       json={"newSecretKey": "a" * 32},
                       headers=_hdr(admin)).status_code == 200


# ---------------------------------------------------------------------------
# Config security: production validation
# ---------------------------------------------------------------------------

def test_production_rejects_missing_admin_password():
    import subprocess, sys, os
    env = {"PATH": os.environ.get("PATH", ""), "NODE_ENV": "production",
           "AGGREGATOR_SECRET_KEY": "prod-encryption-secret-0123456789abcdef0123",
           "JWT_SECRET": "prod-jwt-signing-secret-0123456789abcdef01",
           "AGGREGATOR_DB_PASSWORD": "prod-db-role-password-012345",
           "DATABASE_URL": "postgresql://bootstrap:bootstrap@localhost:5432/appdb?schema=public",
           "CORS_ALLOW_ORIGINS": "https://app.example.com",
           "AGGREGATOR_ALLOW_PRIVILEGED_DB_FALLBACK": "",
           "AGGREGATOR_ADMIN_PASSWORD": ""}
    code = "import main; print('imported ok')"
    r = subprocess.run([sys.executable, "-c", code],
                       cwd=os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."),
                       env=env, capture_output=True, text=True, timeout=60)
    assert r.returncode != 0
    assert "AGGREGATOR_ADMIN_PASSWORD" in (r.stderr + r.stdout)


def test_production_rejects_wildcard_cors():
    import subprocess, sys, os
    env = {"PATH": os.environ.get("PATH", ""), "NODE_ENV": "production",
           "AGGREGATOR_SECRET_KEY": "prod-encryption-secret-0123456789abcdef0123",
           "JWT_SECRET": "prod-jwt-signing-secret-0123456789abcdef01",
           "AGGREGATOR_DB_PASSWORD": "prod-db-role-password-012345",
           "AGGREGATOR_ADMIN_PASSWORD": "ProdAdminPassword123!",
           "DATABASE_URL": "postgresql://bootstrap:bootstrap@localhost:5432/appdb?schema=public",
           "CORS_ALLOW_ORIGINS": "*",
           "AGGREGATOR_ALLOW_PRIVILEGED_DB_FALLBACK": ""}
    code = "import main; print('imported ok')"
    r = subprocess.run([sys.executable, "-c", code],
                       cwd=os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."),
                       env=env, capture_output=True, text=True, timeout=60)
    assert r.returncode != 0
    assert "CORS_ALLOW_ORIGINS" in (r.stderr + r.stdout)
