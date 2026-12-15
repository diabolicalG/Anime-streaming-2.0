import pytest
from unittest.mock import AsyncMock, MagicMock
from app.aggregator import AggregationEngine


class FakeRegistry:
    def __init__(self, providers):
        self._providers = providers
        self.circuit_breakers = {}

    async def list_providers(self):
        return self._providers

    async def get_provider(self, pid):
        for p in self._providers:
            if p["id"] == pid:
                return p
        return None

    async def update_health(self, *a, **k):
        return None


@pytest.mark.asyncio
async def test_aggregate_first_success():
    providers = [
        {"id": "a", "enabled": True, "priority": 2, "base_url": "http://x", "protocol": "rest", "health_path": "/"},
        {"id": "b", "enabled": True, "priority": 1, "base_url": "http://y", "protocol": "rest", "health_path": "/"},
    ]
    reg = FakeRegistry(providers)
    eng = AggregationEngine(reg)

    # monkeypatch _call_provider
    async def fake_call(record, path, params, timeout_ms):
        if record["id"] == "a":
            return {"status": 500, "data": None, "latencyMs": 10}
        return {"status": 200, "data": {"title": "B"}, "latencyMs": 5}
    eng._call_provider = fake_call

    res = await eng.aggregate({"providerIds": ["a", "b"], "strategy": "first-success", "allowPartial": True, "path": "/"})
    assert res["data"].get("title") == "B"
    assert res["degraded"] is True


@pytest.mark.asyncio
async def test_aggregate_partial_degraded():
    providers = [
        {"id": "a", "enabled": True, "priority": 1, "base_url": "http://x", "protocol": "rest"},
        {"id": "b", "enabled": True, "priority": 2, "base_url": "http://y", "protocol": "rest"},
    ]
    reg = FakeRegistry(providers)
    eng = AggregationEngine(reg)

    async def fake_call(record, path, params, timeout_ms):
        if record["id"] == "a":
            raise RuntimeError("boom")
        return {"status": 200, "data": {"title": "B"}, "latencyMs": 5}
    eng._call_provider = fake_call

    res = await eng.aggregate({"providerIds": ["a", "b"], "strategy": "union", "allowPartial": True, "path": "/"})
    assert res["degraded"] is True
    assert any(e.get("provider") == "a" for e in res["errors"])
