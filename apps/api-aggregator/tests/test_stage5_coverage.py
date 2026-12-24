"""Stage 5: ecosystem coverage & integration tests.

Covers: provider discovery (built-ins incl. Consumet/Anikoto), env-driven
onboarding, sync read-only boundary, direct-media vs embed-only pass-through,
and graceful degradation when the backend sync surface is unavailable.
"""
import json

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.aggregator import AggregationEngine, ProviderResult
from app.config import DISCOVERY_TARGETS
from app.discovery import _extra_providers_from_env, discover
from app.routers import providers
from app.routers import sync as sync_router


class CaptureRegistry:
    def __init__(self):
        self.created: dict = {}
        self.circuit_breakers: dict = {}

    async def get_provider(self, pid):
        return self.created.get(pid)

    async def create_provider(self, data):
        self.created[data["id"]] = data
        return data

    async def update_provider(self, pid, data):
        self.created[pid].update(data)
        return self.created[pid]

    async def list_providers(self):
        return list(self.created.values())


# ---------------------------------------------------------------- discovery coverage

@pytest.mark.asyncio
async def test_discovery_registers_full_ecosystem():
    reg = CaptureRegistry()
    await discover(reg)
    ids = set(reg.created.keys())
    builtins_expected = {
        "anime-backend", "shivra", "kuhi", "miruro", "moviebox",
        "anivexa", "anilist", "consumet", "anikoto",
    }
    assert builtins_expected.issubset(ids), f"missing: {builtins_expected - ids}"
    # every DISCOVERY_TARGET has a resolvable base URL
    for t in DISCOVERY_TARGETS:
        rec = reg.created[t["id"]]
        assert rec["baseUrl"].startswith("http"), t["id"]
        assert rec["protocol"] in ("rest", "graphql", "cookie", "html")


@pytest.mark.asyncio
async def test_discovery_idempotent_on_existing_providers():
    reg = CaptureRegistry()
    await discover(reg)
    await discover(reg)  # second run: updates, no duplicates, no crash
    assert len(reg.created) == len(DISCOVERY_TARGETS)


# ---------------------------------------------------------------- env onboarding

@pytest.mark.asyncio
async def test_extra_providers_from_env(monkeypatch):
    monkeypatch.setenv(
        "AGGREGATOR_EXTRA_PROVIDERS_JSON",
        json.dumps([
            {"id": "extra-1", "name": "Extra", "protocol": "rest",
             "baseUrl": "http://localhost:9000", "authType": "bearer",
             "capabilities": ["metadata"], "priority": 3,
             "config": {"health_path": "/health"}},
            {"name": "missing-id"},  # invalid: skipped loudly, no crash
        ]),
    )
    reg = CaptureRegistry()
    await discover(reg)
    assert "extra-1" in reg.created
    assert reg.created["extra-1"]["baseUrl"] == "http://localhost:9000"
    assert reg.created["extra-1"]["authType"] == "bearer"


@pytest.mark.asyncio
async def test_extra_providers_malformed_json_skipped(monkeypatch):
    monkeypatch.setenv("AGGREGATOR_EXTRA_PROVIDERS_JSON", "{not json")
    assert _extra_providers_from_env() == []
    monkeypatch.setenv("AGGREGATOR_EXTRA_PROVIDERS_JSON", '{"not": "a list"}')
    assert _extra_providers_from_env() == []
    monkeypatch.delenv("AGGREGATOR_EXTRA_PROVIDERS_JSON", raising=False)
    assert _extra_providers_from_env() == []


# ---------------------------------------------------------------- sync read-only boundary

class _SyncFakeRegistry:
    circuit_breakers = {}

    async def get_provider(self, pid):
        if pid == "anime-backend":
            return {
                "id": pid, "name": pid, "protocol": "rest",
                "base_url": "http://127.0.0.1:1", "baseUrl": "http://127.0.0.1:1",
                "auth_type": "none", "authType": "none", "capabilities": [],
                "priority": 1, "enabled": True,
                "health": {"status": "unhealthy", "lastChecked": None, "latencyMs": None, "consecutiveFailures": 0},
                "circuitBreaker": {"state": "closed"}, "config": {},
            }
        return None


@pytest.fixture(scope="module")
def sync_client():
    providers.set_registry(_SyncFakeRegistry())
    app = FastAPI()
    app.include_router(sync_router.router)
    return TestClient(app, raise_server_exceptions=False)


def _viewer_hdr():
    from app.auth import issue_tokens
    access, _ = issue_tokens("viewer")
    return {"Authorization": f"Bearer {access}"}


def test_sync_endpoints_are_read_only(sync_client):
    hdr = _viewer_hdr()
    r = sync_client.post("/api/sync/status", headers=hdr, json={})
    assert r.status_code == 405
    r2 = sync_client.post("/api/sync/jobs", headers=hdr, json={})
    assert r2.status_code == 405


def test_sync_status_graceful_when_backend_unavailable(sync_client):
    r = sync_client.get("/api/sync/status", headers=_viewer_hdr())
    assert r.status_code == 200
    body = r.json()
    assert body["available"] is False  # backend unreachable -> honest degradation


def test_sync_requires_auth(sync_client):
    assert sync_client.get("/api/sync/status").status_code == 401


def test_discovery_status_read_only_and_graceful(sync_client):
    hdr = _viewer_hdr()
    # POST must be rejected (read-only surface)
    assert sync_client.post("/api/discovery/status", headers=hdr, json={}).status_code == 405
    # GET degrades gracefully when backend is unreachable
    r = sync_client.get("/api/discovery/status", headers=hdr)
    assert r.status_code == 200
    assert r.json()["available"] is False  # fake backend at 127.0.0.1:1 is down


# ---------------------------------------------------------------- media classification pass-through

def _prov(pid, priority):
    return {
        "id": pid, "name": pid, "protocol": "rest",
        "base_url": "http://x", "baseUrl": "http://x",
        "auth_type": "none", "authType": "none", "capabilities": [],
        "priority": priority, "enabled": True, "config": {},
    }


class _MediaRegistry:
    circuit_breakers = {}

    def __init__(self, providers):
        self._p = {p["id"]: p for p in providers}

    async def get_provider(self, pid):
        return self._p.get(pid)

    async def list_providers(self):
        return list(self._p.values())

    async def update_health(self, pid, status, latency_ms=None, error=None):
        pass

    async def get_secrets(self, pid):
        return {}


@pytest.mark.asyncio
async def test_embed_only_never_promoted_to_direct_media():
    direct = {"url": "http://cdn/x.m3u8", "verificationLevel": "direct_media", "isEmbed": False}
    embed = {"url": "http://embed/y", "verificationLevel": "embed_only", "isEmbed": True}

    async def fake_call(record, path, params, method=None, headers=None, body=None, timeout_ms=None):
        if record["id"] == "direct":
            return ProviderResult("direct", 200, {"sources": [direct]}, None, 1.0)
        return ProviderResult("embed", 200, {"sources": [embed]}, None, 1.0)

    eng = AggregationEngine(_MediaRegistry([_prov("direct", 1), _prov("embed", 2)]))
    eng._call_provider = fake_call
    res = await eng.aggregate(
        {"providerIds": ["direct", "embed"], "strategy": "priority", "path": "/stream"}
    )
    sources = res["data"]["sources"]
    # priority merge keeps the winning provider's list verbatim; the embed
    # source must never appear reclassified as direct media anywhere.
    assert sources == [direct]
    assert res["data"]["_sources"]["sources"]["alternatives"][0]["value"] == [embed]
    assert res["data"]["_sources"]["sources"]["alternatives"][0]["value"][0]["isEmbed"] is True


@pytest.mark.asyncio
async def test_union_preserves_mixed_source_classifications():
    direct = {"url": "http://cdn/x.m3u8", "verificationLevel": "direct_media", "isEmbed": False}
    embed = {"url": "http://embed/y", "verificationLevel": "embed_only", "isEmbed": True}

    async def fake_call(record, path, params, method=None, headers=None, body=None, timeout_ms=None):
        data = {"sources": [direct]} if record["id"] == "direct" else {"sources": [embed]}
        return ProviderResult(record["id"], 200, data, None, 1.0)

    eng = AggregationEngine(_MediaRegistry([_prov("direct", 1), _prov("embed", 2)]))
    eng._call_provider = fake_call
    res = await eng.aggregate(
        {"providerIds": ["direct", "embed"], "strategy": "union", "path": "/stream"}
    )
    merged = res["data"]["sources"]
    assert merged == [direct, embed]
    assert merged[0]["verificationLevel"] == "direct_media"
    assert merged[1]["verificationLevel"] == "embed_only"
    assert merged[1]["isEmbed"] is True


# ---------------------------------------------------------------- coverage invariants

def test_no_provider_invents_duplicate_sync_or_gateway():
    ids = [t["id"] for t in DISCOVERY_TARGETS]
    assert len(ids) == len(set(ids)), "duplicate discovery target ids"
    # aggregator must not register itself or a scheduler as a provider
    assert "sync" not in ids and "scheduler" not in ids and "api-aggregator" not in ids
    # every target is a real HTTP API (has base URL + protocol)
    for t in DISCOVERY_TARGETS:
        assert t["default_url"].startswith("http") or t["base_url_env"], t["id"]
