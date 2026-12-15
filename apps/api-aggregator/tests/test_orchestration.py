import pytest
from app.adapters.base import RestAdapter, CookieSessionAdapter, get_adapter
from app.orchestration import run_health_sweep, route_order


class FakeRegistry:
    def __init__(self, providers):
        self._providers = providers
        self.circuit_breakers = {}
        self.updates = []

    async def list_providers(self):
        return self._providers

    async def update_health(self, pid, status, latency_ms=None, error=None):
        self.updates.append((pid, status, latency_ms))


@pytest.mark.asyncio
async def test_run_health_sweep_records_results(monkeypatch):
    providers = [
        {"id": "a", "enabled": True, "priority": 1, "base_url": "http://a", "protocol": "rest", "config": {"health_path": "/"}},
        {"id": "b", "enabled": True, "priority": 2, "base_url": "http://b", "protocol": "rest", "config": {"health_path": "/"}},
        {"id": "off", "enabled": False, "priority": 3, "base_url": "http://off", "protocol": "rest", "config": {}},
    ]
    reg = FakeRegistry(providers)

    class HealthyAdapter:
        async def health_check(self):
            return {"status": "healthy", "latencyMs": 12, "statusCode": 200}

    import app.orchestration as orch
    monkeypatch.setattr(orch, "get_adapter", lambda p, timeout_ms=3000: HealthyAdapter())

    results = await orch.run_health_sweep(reg)
    assert {r["provider"] for r in results} == {"a", "b"}  # disabled provider skipped
    assert all(r["status"] == "healthy" for r in results)
    assert len(reg.updates) == 2


def test_route_order_prefers_enabled_closed_then_priority():
    providers = [
        {"id": "disabled", "enabled": False, "priority": 1, "circuitBreaker": {"state": "closed"}},
        {"id": "open", "enabled": True, "priority": 1, "circuitBreaker": {"state": "open"}},
        {"id": "healthy-low", "enabled": True, "priority": 5, "circuitBreaker": {"state": "closed"}},
        {"id": "healthy-high", "enabled": True, "priority": 2, "circuitBreaker": {"state": "closed"}},
    ]
    ordered = [p["id"] for p in route_order(providers)]
    assert ordered == ["healthy-high", "healthy-low", "open", "disabled"]


def test_auth_headers_from_secrets():
    prov = {
        "id": "p", "protocol": "rest", "base_url": "http://x",
        "authType": "bearer",
        "secrets": {"bearer_token": "abc", "api_key": "k1", "cookie": "sid=1"},
        "config": {},
    }
    adapter = RestAdapter(prov)
    h = adapter.get_auth_headers()
    assert h["Authorization"] == "Bearer abc"
    assert h["X-API-Key"] == "k1"
    assert h["Cookie"] == "sid=1"


def test_auth_headers_inject_secrets_regardless_of_auth_type():
    prov = {"id": "p", "protocol": "rest", "base_url": "http://x", "authType": "none", "secrets": {"api_key": "k"}}
    assert RestAdapter(prov).get_auth_headers() == {"X-API-Key": "k"}


def test_auth_headers_empty_when_no_secrets():
    prov = {"id": "p", "protocol": "rest", "base_url": "http://x", "authType": "bearer", "secrets": {}}
    assert RestAdapter(prov).get_auth_headers() == {}


def test_cookie_adapter_registered():
    prov = {"id": "p", "protocol": "cookie", "base_url": "http://x"}
    assert isinstance(get_adapter(prov), CookieSessionAdapter)
