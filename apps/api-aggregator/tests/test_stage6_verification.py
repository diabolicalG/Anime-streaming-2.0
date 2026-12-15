"""Stage 6: final engineering verification.

Audit-found defects covered here:
- adapter cache staleness (config/secret changes ignored until restart)
- engine deadline enforcement (misbehaving adapters cannot hang aggregation)

Plus failure/performance evidence: multiple simultaneous failures, slow
provider timeout, concurrent load latency, circuit-breaker recovery timing,
resource cleanup, and compose deployment invariants (8006 expose-only).
"""
import asyncio
import time

import pytest

from app.aggregator import AggregationEngine, ProviderResult
from app.circuit_breaker import CircuitBreaker


class FakeAdapter:
    constructed = 0
    closed = 0

    def __init__(self, provider, timeout_ms=5000):
        type(self).constructed += 1
        self.provider = provider
        self.timeout_ms = timeout_ms
        self.closed_flag = False

    async def fetch(self, path=None, params=None, method="GET", headers=None):
        return {"status": 200, "data": {"v": 1}, "headers": {}, "error": None}

    def normalize(self, raw):
        return raw.get("data") if isinstance(raw, dict) else raw

    async def aclose(self):
        self.closed_flag = True
        type(self).closed += 1


class MutableRegistry:
    def __init__(self, record, secrets=None):
        self.record = record
        self.secrets = secrets or {}
        self.circuit_breakers: dict = {}
        self.health_calls: list = []

    async def get_provider(self, pid):
        return self.record

    async def list_providers(self):
        return [self.record]

    async def update_health(self, pid, status, latency_ms=None, error=None):
        self.health_calls.append((pid, status))

    async def get_secrets(self, pid):
        return dict(self.secrets)


def _prov(pid="a", base_url="http://x", priority=5):
    return {
        "id": pid, "name": pid, "protocol": "rest",
        "base_url": base_url, "baseUrl": base_url,
        "auth_type": "none", "authType": "none", "capabilities": [],
        "priority": priority, "enabled": True, "config": {},
    }


# ---------------------------------------------------------------- adapter cache invalidation

@pytest.mark.asyncio
async def test_adapter_cache_invalidated_on_config_or_secret_change(monkeypatch):
    FakeAdapter.constructed = 0
    FakeAdapter.closed = 0
    created: list = []

    def fake_get_adapter(provider, timeout_ms=5000):
        a = FakeAdapter(provider, timeout_ms)
        created.append(a)
        return a

    monkeypatch.setattr("app.aggregator.get_adapter", fake_get_adapter)
    reg = MutableRegistry(_prov(), secrets={"bearer_token": "one"})
    eng = AggregationEngine(reg)

    await eng.aggregate({"providerIds": ["a"], "path": "/x"})
    await eng.aggregate({"providerIds": ["a"], "path": "/x"})
    assert FakeAdapter.constructed == 1  # cached across calls

    # secret rotation must invalidate (old adapter closed, new one built)
    reg.secrets = {"bearer_token": "two"}
    await eng.aggregate({"providerIds": ["a"], "path": "/x"})
    assert FakeAdapter.constructed == 2
    assert FakeAdapter.closed == 1
    assert created[0].closed_flag is True

    # base_url change must invalidate too
    reg.record = _prov(base_url="http://y")
    await eng.aggregate({"providerIds": ["a"], "path": "/x"})
    assert FakeAdapter.constructed == 3

    await eng.close_adapters()
    assert FakeAdapter.closed == 3


# ---------------------------------------------------------------- failure modes

class _Reg:
    circuit_breakers: dict

    def __init__(self, providers):
        self._p = {p["id"]: p for p in providers}
        self.circuit_breakers = {}

    async def get_provider(self, pid):
        return self._p.get(pid)

    async def list_providers(self):
        return list(self._p.values())

    async def update_health(self, pid, status, latency_ms=None, error=None):
        pass

    async def get_secrets(self, pid):
        return {}


@pytest.mark.asyncio
async def test_multiple_simultaneous_failures_all_recorded():
    async def fake_call(record, path, params, timeout_ms):
        pid = record["id"]
        if pid == "a":
            return ProviderResult(pid, 500, None, "HTTP 500", 5.0)
        if pid == "b":
            return ProviderResult(pid, 0, None, "timeout after 5000ms", 5000.0)
        return ProviderResult(pid, 0, None, "connection refused", 3.0)

    eng = AggregationEngine(_Reg([_prov("a"), _prov("b"), _prov("c")]))
    eng._call_provider = fake_call
    res = await eng.aggregate({"providerIds": ["a", "b", "c"], "allowPartial": True})
    assert res["degraded"] is True
    assert res["data"] == {"_sources": {}}
    assert {e["provider"] for e in res["errors"]} == {"a", "b", "c"}
    assert all(s["status"] in (0, 500) for s in res["sources"])


@pytest.mark.asyncio
async def test_slow_provider_times_out_fast_provider_wins(monkeypatch):
    class SlowAdapter(FakeAdapter):
        async def fetch(self, path=None, params=None, method="GET", headers=None):
            await asyncio.sleep(5)
            return {"status": 200, "data": {}, "headers": {}, "error": None}

    class FastAdapter(FakeAdapter):
        async def fetch(self, path=None, params=None, method="GET", headers=None):
            return {"status": 200, "data": {"v": "fast"}, "headers": {}, "error": None}

    def fake_get_adapter(provider, timeout_ms=5000):
        cls = SlowAdapter if provider["id"] == "slow" else FastAdapter
        return cls(provider, timeout_ms)

    monkeypatch.setattr("app.aggregator.get_adapter", fake_get_adapter)
    eng = AggregationEngine(_Reg([_prov("slow"), _prov("fast")]))
    start = time.monotonic()
    res = await eng.aggregate(
        {"providerIds": ["slow", "fast"], "timeoutMs": 300, "allowPartial": True}
    )
    elapsed = time.monotonic() - start
    assert elapsed < 2.0  # engine deadline fires; does not wait 5s for slow
    assert res["degraded"] is True
    assert res["data"]["v"] == "fast"
    errs = {e["provider"]: e["error"] for e in res["errors"]}
    assert errs["slow"].startswith("timeout")


@pytest.mark.asyncio
async def test_circuit_breaker_recovers_after_cooldown():
    state = {"fail": True}

    class FlakyAdapter(FakeAdapter):
        async def fetch(self, path=None, params=None, method="GET", headers=None):
            if state["fail"]:
                return {"status": 500, "data": None, "headers": {}, "error": None}
            return {"status": 200, "data": {"v": 1}, "headers": {}, "error": None}

    import app.aggregator as aggmod

    eng = AggregationEngine(_Reg([_prov("a")]))
    cb = CircuitBreaker(failure_threshold=2, cooldown_seconds=1)
    eng.registry.circuit_breakers = {"a": cb}

    orig = aggmod.get_adapter
    aggmod.get_adapter = lambda provider, timeout_ms=5000: FlakyAdapter(provider, timeout_ms)
    try:
        # two failures open the circuit
        for _ in range(2):
            res = await eng.aggregate({"providerIds": ["a"]})
            assert res["degraded"] is True
        assert cb.state == "open"
        # rejected while open (adapter not consulted successfully)
        res = await eng.aggregate({"providerIds": ["a"]})
        assert res["errors"][0]["error"].startswith("circuit open")
        # wait out cooldown, heal upstream, probe succeeds -> closed
        await asyncio.sleep(1.2)
        state["fail"] = False
        res = await eng.aggregate({"providerIds": ["a"]})
        assert res["degraded"] is False
        assert cb.state == "closed"
        assert cb.consecutive_failures == 0
    finally:
        aggmod.get_adapter = orig


@pytest.mark.asyncio
async def test_concurrent_aggregations_parallel_not_sequential(monkeypatch):
    class SleepyAdapter(FakeAdapter):
        async def fetch(self, path=None, params=None, method="GET", headers=None):
            await asyncio.sleep(0.3)
            return {"status": 200, "data": {"v": 1}, "headers": {}, "error": None}

        def normalize(self, raw):
            return raw.get("data") if isinstance(raw, dict) else raw

    monkeypatch.setattr(
        "app.aggregator.get_adapter",
        lambda provider, timeout_ms=5000: SleepyAdapter(provider, timeout_ms),
    )
    eng = AggregationEngine(_Reg([_prov("a"), _prov("b"), _prov("c")]))

    start = time.monotonic()
    results = await asyncio.gather(
        *[eng.aggregate({"providerIds": ["a", "b", "c"], "path": "/x"}) for _ in range(10)]
    )
    elapsed = time.monotonic() - start
    assert all(not r["degraded"] for r in results)
    # 30 provider calls at 0.3s each: sequential would take >=9s; parallel ~0.3-1s
    assert elapsed < 3.0, f"elapsed {elapsed:.2f}s suggests sequential execution"


# ---------------------------------------------------------------- deployment invariants

@pytest.mark.asyncio
async def test_concurrent_migrations_serialize_via_advisory_lock():
    """Two simultaneous _ensure_schema_migrated calls (simulating replicas
    booting together) must both complete without DDL races."""
    from sqlalchemy.ext.asyncio import create_async_engine

    import app.db as dbmod
    from app.config import ASYNC_DATABASE_URL

    if not ASYNC_DATABASE_URL:
        pytest.skip("no DATABASE_URL configured")
    engine = create_async_engine(ASYNC_DATABASE_URL)
    try:
        async with engine.connect() as conn:
            from sqlalchemy import text

            await conn.scalar(text("SELECT 1"))
    except Exception:
        await engine.dispose()
        pytest.skip("PostgreSQL unreachable; advisory-lock test needs a real instance")
    try:
        results = await asyncio.gather(
            dbmod._ensure_schema_migrated(engine),
            dbmod._ensure_schema_migrated(engine),
            return_exceptions=True,
        )
    finally:
        await engine.dispose()
    assert all(not isinstance(r, BaseException) for r in results), results

def test_compose_aggregator_expose_only_not_published():
    from pathlib import Path

    import yaml

    root = Path(__file__).resolve().parents[3]
    for fname in ("docker-compose.yml", "docker-compose.prod.yml"):
        doc = yaml.safe_load((root / fname).read_text())
        svc = doc["services"]["api-aggregator"]
        assert "8006" in [str(x) for x in svc.get("expose", [])], fname
        assert "ports" not in svc, f"{fname}: aggregator must not publish 8006 to host"
        text = (root / fname).read_text()
        assert "8006:8006" not in text, f"{fname}: 8006 must not be port-mapped"
    # dev compose must not default the aggregator secret
    dev = (root / "docker-compose.yml").read_text()
    assert "dev-secret-key" not in dev
