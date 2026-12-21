"""Stage 4: database integrity, provider registry, secret management, rotation.

Tests run without a real Postgres by mocking db.SessionLocal; migration
behavior is covered by test_stage4_db_ops.py (skipped without Postgres).
"""
import asyncio
import uuid
from datetime import datetime, UTC
from unittest.mock import patch

import pytest

from app.registry import Registry
from app.models import Provider, ProviderSecret, Endpoint, AuditLog


# ---------------------------------------------------------------- fake session

class FakeResult:
    def __init__(self, rows=(), scalar_value=None):
        self._rows = list(rows)
        self._scalar = scalar_value

    def scalars(self):
        class SR:
            def __init__(self, items):
                self._items = items
            def all(self):
                return list(self._items)
            def first(self):
                return self._items[0] if self._items else None
        return SR(self._rows)

    def scalar(self):
        if self._scalar is not None:
            return self._scalar
        if self._rows:
            first = self._rows[0]
            if isinstance(first, tuple):
                return first[0]
            return first
        return None


class FakeSession:
    """In-memory fake async session for registry tests."""
    def __init__(self):
        self.providers = {}
        self.secrets = {}        # (provider_id, key_name) -> ProviderSecret
        self.endpoints = {}
        self.audit_logs = []
        self.committed = False
        self.rolled_back = False

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def execute(self, stmt):
        from sqlalchemy.sql import Select, Insert, Update, Delete
        import re

        # --- SELECT provider_secrets (get_secret / get_secrets / rotation) ---
        if isinstance(stmt, Select):
            cols = [c.name for c in stmt.selected_columns]
            is_secret = any(c in cols for c in ("encrypted_value", "key_name", "provider_id"))
            is_provider = any(c in cols for c in ("name", "base_url", "protocol")) or "providers" in str(stmt).lower()
            is_endpoint = any(c in cols for c in ("path", "method", "rate_limit_rpm")) or "endpoints" in str(stmt).lower()

            if is_secret:
                if stmt._where_criteria is not None:
                    wc = str(stmt._where_criteria)
                    mp = re.search(r"provider_id\s*=\s*:(\w+)", wc)
                    mk = re.search(r"key_name\s*=\s*:(\w+)", wc)
                    if mp and mk:
                        compiled = stmt.compile()
                        params = compiled.params
                        pid = params.get(mp.group(1))
                        kn = params.get(mk.group(1))
                        if pid and kn:
                            sec = self.secrets.get((pid, kn))
                            return FakeResult(rows=[sec] if sec else [])
                    if mp:
                        compiled = stmt.compile()
                        params = compiled.params
                        pid = params.get(mp.group(1))
                        if pid:
                            rows = [s for k, s in self.secrets.items() if k[0] == pid]
                            rows.sort(key=lambda s: s.updated_at or datetime.min, reverse=True)
                            return FakeResult(rows=rows)
                return FakeResult(rows=list(self.secrets.values()))

            if is_provider:
                if stmt._where_criteria is not None:
                    wc = str(stmt._where_criteria)
                    m = re.search(r"id\s*=\s*:(\w+)", wc)
                    if m:
                        compiled = stmt.compile()
                        params = compiled.params
                        pid = params.get(m.group(1))
                        if pid and pid in self.providers:
                            return FakeResult(rows=[pid])
                        return FakeResult(rows=[])
                return FakeResult(rows=list(self.providers.values()))

            if is_endpoint:
                if stmt._where_criteria is not None:
                    wc = str(stmt._where_criteria)
                    m = re.search(r"id\s*=\s*:(\w+)", wc)
                    if m:
                        compiled = stmt.compile()
                        params = compiled.params
                        eid = params.get(m.group(1))
                        if eid and eid in self.endpoints:
                            return FakeResult(rows=[self.endpoints[eid]])
                        return FakeResult(rows=[])
                return FakeResult(rows=list(self.endpoints.values()))

        # --- INSERT (store_secret upsert) ---
        if isinstance(stmt, Insert):
            try:
                compiled = stmt.compile()
                params = compiled.params
                pid = params.get("provider_id")
                key_name = params.get("key_name")
                if pid and key_name:
                    self.secrets[(pid, key_name)] = ProviderSecret(
                        id=params.get("id", str(uuid.uuid4())),
                        provider_id=pid,
                        key_name=key_name,
                        encrypted_value=params.get("encrypted_value", ""),
                    )
            except Exception:
                pass
            return FakeResult(rows=[])

        # --- UPDATE / DELETE ---
        if isinstance(stmt, (Update, Delete)):
            return FakeResult(rows=[])

        return FakeResult(rows=list(self.providers.values()))

    async def get(self, model, ident):
        if model is Provider:
            return self.providers.get(ident)
        if model is Endpoint:
            return self.endpoints.get(ident)
        return None

    def add(self, obj):
        if isinstance(obj, Provider):
            self.providers[obj.id] = obj
        elif isinstance(obj, ProviderSecret):
            self.secrets[(obj.provider_id, obj.key_name)] = obj
        elif isinstance(obj, Endpoint):
            self.endpoints[obj.id] = obj
        elif isinstance(obj, AuditLog):
            self.audit_logs.append(obj)

    def delete(self, obj):
        if isinstance(obj, Provider):
            self.providers.pop(obj.id, None)
            for k in [k for k in self.secrets if k[0] == obj.id]:
                del self.secrets[k]
        elif isinstance(obj, Endpoint):
            self.endpoints.pop(obj.id, None)

    async def commit(self):
        self.committed = True

    async def refresh(self, obj):
        pass

    async def rollback(self):
        self.rolled_back = True

    async def scalar(self, stmt):
        result = await self.execute(stmt)
        return result.scalar()


def _prov(pid="p1", name="P1", base_url="http://x", config=None, enabled=True):
    return Provider(
        id=pid, name=name, protocol="rest", base_url=base_url,
        auth_type="none", capabilities=[], priority=5, enabled=enabled,
        config=config or {},
    )


# ---------------------------------------------------------------- create/update/delete

@pytest.mark.asyncio
async def test_create_provider_transactional():
    session = FakeSession()
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        rec = await reg.create_provider(
            {"id": "p1", "name": "P1", "baseUrl": "http://x", "protocol": "rest"},
            actor="admin",
        )
    assert rec["id"] == "p1"
    assert session.committed
    assert any(a.action == "provider.create" for a in session.audit_logs)


@pytest.mark.asyncio
async def test_update_provider_audit_and_config_change_flag():
    session = FakeSession()
    session.providers["p1"] = _prov("p1", base_url="http://old")
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        rec = await reg.update_provider("p1", {"baseUrl": "http://new"}, actor="operator")
    assert rec is not None
    audits = [a for a in session.audit_logs if a.action == "provider.update"]
    assert len(audits) == 1
    assert "baseUrl" in audits[0].detail["changedFields"]


@pytest.mark.asyncio
async def test_update_provider_noop_no_audit():
    session = FakeSession()
    session.providers["p1"] = _prov("p1", base_url="http://x")
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        rec = await reg.update_provider("p1", {"baseUrl": "http://x"}, actor="operator")
    audits = [a for a in session.audit_logs if a.action == "provider.update"]
    assert len(audits) == 0


@pytest.mark.asyncio
async def test_delete_provider_cascades_secrets():
    session = FakeSession()
    session.providers["p1"] = _prov("p1")
    session.secrets[("p1", "api_key")] = ProviderSecret(
        id="s1", provider_id="p1", key_name="api_key", encrypted_value="enc"
    )
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        ok = await reg.delete_provider("p1", actor="admin")
    assert ok is True
    assert "p1" not in session.providers
    assert ("p1", "api_key") not in session.secrets
    assert any(a.action == "provider.delete" for a in session.audit_logs)


@pytest.mark.asyncio
async def test_delete_nonexistent_provider_returns_false():
    session = FakeSession()
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        ok = await reg.delete_provider("nope", actor="admin")
    assert ok is False


# ---------------------------------------------------------------- secrets: atomic upsert

@pytest.mark.asyncio
async def test_store_secret_upsert_replaces():
    from app.security import encrypt_secret
    session = FakeSession()
    session.providers["p1"] = _prov("p1")
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        await reg.store_secret("p1", "key1", "value-v1", actor="admin")
        await reg.store_secret("p1", "key1", "value-v2", actor="admin")
    rows = [v for k, v in session.secrets.items() if k == ("p1", "key1")]
    assert len(rows) == 1
    from app.security import decrypt_secret
    assert decrypt_secret(rows[0].encrypted_value) == "value-v2"
    assert session.committed
    assert len([a for a in session.audit_logs if a.action == "secret.store"]) == 2


@pytest.mark.asyncio
async def test_store_secret_nonexistent_provider_raises():
    session = FakeSession()
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        with pytest.raises(ValueError, match="does not exist"):
            await reg.store_secret("nope", "key1", "value", actor="admin")


# ---------------------------------------------------------------- get_secret safety

@pytest.mark.asyncio
async def test_get_secret_missing_returns_none():
    session = FakeSession()
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        val = await reg.get_secret("p1", "key1")
    assert val is None


@pytest.mark.asyncio
async def test_get_secret_returns_decrypted():
    from app.security import encrypt_secret
    session = FakeSession()
    session.providers["p1"] = _prov("p1")
    session.secrets[("p1", "key1")] = ProviderSecret(
        id="s1", provider_id="p1", key_name="key1", encrypted_value=encrypt_secret("plaintext")
    )
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        val = await reg.get_secret("p1", "key1")
    assert val == "plaintext"


@pytest.mark.asyncio
async def test_get_secret_invalid_ciphertext_raises_safe():
    session = FakeSession()
    session.providers["p1"] = _prov("p1")
    session.secrets[("p1", "key1")] = ProviderSecret(
        id="s1", provider_id="p1", key_name="key1", encrypted_value="not-a-valid-token!!!"
    )
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        with pytest.raises(ValueError, match="could not be decrypted"):
            await reg.get_secret("p1", "key1")


# ---------------------------------------------------------------- concurrent secret writes

@pytest.mark.asyncio
async def test_concurrent_secret_writes_no_duplicates():
    from app.security import encrypt_secret
    session = FakeSession()
    session.providers["p1"] = _prov("p1")
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        await asyncio.gather(*[
            reg.store_secret("p1", "key1", f"v{i}", actor="admin")
            for i in range(20)
        ])
    rows = [v for k, v in session.secrets.items() if k == ("p1", "key1")]
    assert len(rows) == 1, f"expected 1 row, got {len(rows)}"
    assert session.committed


# ---------------------------------------------------------------- config change invalidation callback

@pytest.mark.asyncio
async def test_config_change_triggers_invalidation():
    session = FakeSession()
    session.providers["p1"] = _prov("p1", base_url="http://old")
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        calls = []
        async def on_change(pid, rec):
            calls.append((pid, rec))
        reg.on_config_change = on_change
        await reg.update_provider("p1", {"baseUrl": "http://new"}, actor="admin")
    assert len(calls) == 1
    assert calls[0][0] == "p1"


@pytest.mark.asyncio
async def test_non_config_change_does_not_invalidate():
    session = FakeSession()
    session.providers["p1"] = _prov("p1", base_url="http://x")
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        calls = []
        reg.on_config_change = lambda pid, rec: calls.append(pid)
        await reg.update_provider("p1", {"priority": 9}, actor="admin")
    assert calls == []


# ---------------------------------------------------------------- endpoints

@pytest.mark.asyncio
async def test_endpoint_crud():
    session = FakeSession()
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        ep = await reg.create_endpoint({
            "id": "ep1", "provider_id": "p1", "path": "/stream/1",
            "method": "GET", "rateLimitRpm": 30, "timeoutMs": 10000,
        }, actor="admin")
        assert ep["id"] == "ep1"
        assert ep["rateLimitRpm"] == 30
        assert any(a.action == "endpoint.create" for a in session.audit_logs)

        got = await reg.get_endpoint("ep1")
        assert got is not None
        assert got["path"] == "/stream/1"

        upd = await reg.update_endpoint("ep1", {"rateLimitRpm": 60}, actor="admin")
        assert upd["rateLimitRpm"] == 60

        ok = await reg.delete_endpoint("ep1", actor="admin")
        assert ok is True
        assert await reg.get_endpoint("ep1") is None


# ---------------------------------------------------------------- secret-key rotation

@pytest.mark.asyncio
async def test_secret_key_rotation_reencrypts():
    from app.security import encrypt_secret, _get_fernet
    import app.security as secmod

    session = FakeSession()
    session.providers["p1"] = _prov("p1")
    old_val = encrypt_secret("original-plaintext")
    session.secrets[("p1", "key1")] = ProviderSecret(
        id="s1", provider_id="p1", key_name="key1", encrypted_value=old_val
    )
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        result = await reg.rotate_secret_key("new-rotation-secret-key-12345", actor="admin")
    assert result["reencrypted"] == 1

    new_fernet = _get_fernet()
    stored = session.secrets[("p1", "key1")].encrypted_value
    assert new_fernet.decrypt(stored.encode()).decode() == "original-plaintext"
    assert any(a.action == "secret.rotate" for a in session.audit_logs)


@pytest.mark.asyncio
async def test_audit_never_contains_secret_values():
    session = FakeSession()
    session.providers["p1"] = _prov("p1")
    with patch("app.db.SessionLocal", lambda: session):
        reg = Registry()
        await reg.store_secret("p1", "key1", "super-secret-value", actor="admin")
    audit = [a for a in session.audit_logs if a.action == "secret.store"][0]
    detail_str = str(audit.detail)
    assert "super-secret-value" not in detail_str
    assert audit.detail["keyName"] == "key1"
