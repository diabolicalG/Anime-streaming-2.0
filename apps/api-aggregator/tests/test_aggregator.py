"""Stage 2: aggregation engine correctness tests.

Covers: HTTP errors (404/429/500), timeouts, malformed responses,
connection failures, allowPartial semantics, priority vs union merge,
collection dedup, source attribution, circuit-breaker thresholds and
transitions, concurrent failure counting, sequential failover order,
and cancellation/timeout cleanup.
"""
import asyncio
import time

import pytest

from app.aggregator import AggregationEngine, ProviderResult, normalize_strategy
from app.circuit_breaker import CircuitBreaker


class FakeRegistry:
    def __init__(self, providers):
        self._providers = {p["id"]: p for p in providers}
        self.circuit_breakers: dict = {}
        self.health_calls: list = []

    async def list_providers(self):
        return list(self._providers.values())

    async def get_provider(self, pid):
        return self._providers.get(pid)

    async def update_health(self, pid, status, latency_ms=None, error=None):
        self.health_calls.append((pid, status, latency_ms, error))

    async def get_secrets(self, pid):
        return {}


def prov(pid, priority=5, base_url="http://x", protocol="rest", health_path="/", enabled=True):
    return {
        "id": pid,
        "name": pid,
        "protocol": protocol,
        "base_url": base_url,
        "baseUrl": base_url,
        "auth_type": "none",
        "authType": "none",
        "capabilities": [],
        "priority": priority,
        "enabled": enabled,
        "config": {"health_path": health_path},
    }


def result(pid, status=200, data=None, error=None, latency_ms=1.0):
    return ProviderResult(pid, status, data, error, latency_ms)


def engine_with(providers, monkeypatch_call=None):
    reg = FakeRegistry(providers)
    eng = AggregationEngine(reg)
    if monkeypatch_call is not None:
        if not asyncio.iscoroutinefunction(monkeypatch_call):
            orig = monkeypatch_call

            async def wrapper(record, path, params, timeout_ms):
                return orig(record, path, params, timeout_ms)

            eng._call_provider = wrapper
        else:
            eng._call_provider = monkeypatch_call
    return eng, reg


# ---------------------------------------------------------------- strategy normalization

@pytest.mark.asyncio
async def test_normalize_strategy_aliases_and_defaults():
    assert normalize_strategy(None) == "priority"
    assert normalize_strategy("priority-merge") == "priority"
    assert normalize_strategy("PRIORITY") == "priority"
    assert normalize_strategy("union") == "union"
    assert normalize_strategy("first-success") == "first-success"
    with pytest.raises(ValueError):
        normalize_strategy("bogus")


# ---------------------------------------------------------------- error recording

@pytest.mark.asyncio
async def test_http_404_recorded_as_failure():
    call = lambda r, p, params, tm: result(r["id"], 404, None, "HTTP 404")
    eng, reg = engine_with([prov("a")], call)
    res = await eng.aggregate({"providerIds": ["a"], "path": "/x"})
    assert res["degraded"] is True
    assert res["errors"] == [{"provider": "a", "error": "HTTP 404"}]
    src = res["sources"][0]
    assert src["provider"] == "a" and src["status"] == 404 and src["error"] == "HTTP 404"


@pytest.mark.asyncio
async def test_http_429_and_500_recorded():
    call = lambda r, p, params, tm: result(r["id"], 429 if r["id"] == "a" else 500)
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"]})
    assert res["degraded"] is True
    assert {e["provider"] for e in res["errors"]} == {"a", "b"}
    assert res["data"] == {"_sources": {}}


@pytest.mark.asyncio
async def test_timeout_recorded():
    call = lambda r, p, params, tm: result(r["id"], 0, None, "ConnectTimeout: ...")
    eng, _ = engine_with([prov("a")], call)
    res = await eng.aggregate({"providerIds": ["a"]})
    assert res["degraded"] is True
    assert res["errors"][0]["provider"] == "a"
    assert res["sources"][0]["status"] == 0


@pytest.mark.asyncio
async def test_connection_failure_recorded():
    call = lambda r, p, params, tm: result(r["id"], 0, None, "failed to connect to internal.host")
    eng, _ = engine_with([prov("a")], call)
    res = await eng.aggregate({"providerIds": ["a"]})
    assert res["errors"][0]["error"].endswith("internal.host")


@pytest.mark.asyncio
async def test_malformed_response_is_a_failure():
    async def boom(record, path, params, timeout_ms):
        raise ValueError("invalid json: expect value")
    eng, _ = engine_with([prov("a")], boom)
    res = await eng.aggregate({"providerIds": ["a"]})
    assert res["degraded"] is True
    assert "invalid json" in res["errors"][0]["error"]


# ---------------------------------------------------------------- allowPartial

@pytest.mark.asyncio
async def test_allow_partial_false_fails_on_any_failure():
    call = lambda r, p, params, tm: result(r["id"], 200 if r["id"] == "a" else 500)
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"], "allowPartial": False})
    assert res["data"] is None
    assert res["degraded"] is True
    assert res["errors"] == [{"provider": "b", "error": "HTTP 500"}]
    assert res["sources"][0]["status"] == 200
    assert res["sources"][1]["status"] == 500


@pytest.mark.asyncio
async def test_allow_partial_true_returns_available_results():
    call = lambda r, p, params, tm: result(r["id"], 200 if r["id"] == "a" else 500, data={"v": r["id"]})
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"], "allowPartial": True})
    assert res["degraded"] is True
    assert res["data"]["v"] == "a"
    assert res["errors"] == [{"provider": "b", "error": "HTTP 500"}]


@pytest.mark.asyncio
async def test_no_failures_not_degraded():
    call = lambda r, p, params, tm: result(r["id"], 200, data={"v": r["id"]})
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"]})
    assert res["degraded"] is False
    assert res["errors"] == []


# ---------------------------------------------------------------- priority merge

@pytest.mark.asyncio
async def test_priority_merge_higher_priority_wins_conflict():
    call = lambda r, p, params, tm: (
        result(r["id"], 200, {"title": "A-v", "onlyA": 1})
        if r["id"] == "low"
        else result(r["id"], 200, {"title": "B-v", "onlyB": 2})
    )
    eng, _ = engine_with([prov("low", priority=5), prov("high", priority=1)], call)
    res = await eng.aggregate({"providerIds": ["low", "high"], "strategy": "priority"})
    assert res["data"]["title"] == "B-v"
    assert res["data"]["onlyA"] == 1
    assert res["data"]["onlyB"] == 2
    src = res["data"]["_sources"]
    assert src["title"]["provider"] == "high"
    assert src["title"]["alternatives"] == [{"provider": "low", "value": "A-v"}]
    assert src["onlyA"]["provider"] == "low"


@pytest.mark.asyncio
async def test_priority_merge_deterministic_regardless_of_request_order():
    call = lambda r, p, params, tm: result(r["id"], 200, {"k": r["id"]})
    eng, _ = engine_with([prov("x", priority=1), prov("y", priority=2)], call)
    for ids in (["x", "y"], ["y", "x"]):
        res = await eng.aggregate({"providerIds": ids, "strategy": "priority"})
        assert res["data"]["k"] == "x"
        assert res["data"]["_sources"]["k"]["provider"] == "x"


@pytest.mark.asyncio
async def test_priority_merge_missing_field_falls_back():
    call = lambda r, p, params, tm: (
        result(r["id"], 200, {"shared": 1}) if r["id"] == "low" else result(r["id"], 200, {"other": 2})
    )
    eng, _ = engine_with([prov("low", priority=5), prov("high", priority=1)], call)
    res = await eng.aggregate({"providerIds": ["low", "high"], "strategy": "priority"})
    assert res["data"]["shared"] == 1
    assert res["data"]["other"] == 2


# ---------------------------------------------------------------- union merge

@pytest.mark.asyncio
async def test_union_merge_concatenates_and_dedups_lists_stably():
    call = lambda r, p, params, tm: (
        result(r["id"], 200, {"tags": [1, 2, 2]})
        if r["id"] == "a"
        else result(r["id"], 200, {"tags": [2, 3]})
    )
    eng, _ = engine_with([prov("a", priority=1), prov("b", priority=2)], call)
    res = await eng.aggregate({"providerIds": ["a", "b"], "strategy": "union"})
    assert res["data"]["tags"] == [1, 2, 3]
    src = res["data"]["_sources"]
    assert src["tags"]["provider"] == "a"
    assert src["tags"]["alternatives"] == [{"provider": "b", "value": [2, 3]}]


@pytest.mark.asyncio
async def test_union_merge_dicts_recursively_first_seen_conflict():
    call = lambda r, p, params, tm: (
        result(r["id"], 200, {"meta": {"a": 1, "b": 2}})
        if r["id"] == "a"
        else result(r["id"], 200, {"meta": {"a": 9, "c": 3}})
    )
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"], "strategy": "union"})
    assert res["data"]["meta"] == {"a": 1, "b": 2, "c": 3}


@pytest.mark.asyncio
async def test_union_merge_scalars_first_seen():
    call = lambda r, p, params, tm: (
        result(r["id"], 200, {"k": "from-a"})
        if r["id"] == "a"
        else result(r["id"], 200, {"k": "from-b"})
    )
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"], "strategy": "union"})
    assert res["data"]["k"] == "from-a"


# ---------------------------------------------------------------- source attribution

@pytest.mark.asyncio
async def test_every_returned_field_listed_as_source_contributor():
    call = lambda r, p, params, tm: result(r["id"], 200, {"f1": 1, "f2": 2})
    eng, reg = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"]})
    src_map = {s["provider"]: s for s in res["sources"]}
    assert set(src_map["a"]["fields"]) == {"f1", "f2"}
    assert set(src_map["b"]["fields"]) == {"f1", "f2"}


@pytest.mark.asyncio
async def test_failed_provider_contributes_no_fields():
    call = lambda r, p, params, tm: (
        result(r["id"], 200, {"f": 1}) if r["id"] == "a" else result(r["id"], 500)
    )
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"]})
    src_map = {s["provider"]: s for s in res["sources"]}
    assert src_map["a"]["fields"] == ["f"]
    assert src_map["b"]["fields"] == []


# ---------------------------------------------------------------- first-success

@pytest.mark.asyncio
async def test_first_success_picks_highest_priority_ok():
    call = lambda r, p, params, tm: (
        result(r["id"], 500) if r["id"] == "top" else result(r["id"], 200, {"v": r["id"]})
    )
    eng, _ = engine_with([prov("top", priority=1), prov("mid", priority=2)], call)
    res = await eng.aggregate({"providerIds": ["top", "mid"], "strategy": "first-success"})
    assert res["data"]["v"] == "mid"


# ---------------------------------------------------------------- circuit breaker

@pytest.mark.asyncio
async def test_cb_opens_after_threshold_and_rejects():
    cb = CircuitBreaker(failure_threshold=3, cooldown_seconds=60)
    assert cb.allow_request() is True
    for _ in range(3):
        cb.record_failure()
    assert cb.state == "open"
    assert cb.consecutive_failures == 3
    assert cb.allow_request() is False


@pytest.mark.asyncio
async def test_cb_success_closes_after_failures():
    cb = CircuitBreaker(failure_threshold=2, cooldown_seconds=60)
    cb.record_failure()
    cb.record_failure()
    assert cb.state == "open"
    cb.record_success()
    assert cb.state == "closed"
    assert cb.consecutive_failures == 0


@pytest.mark.asyncio
async def test_cb_half_open_admits_exactly_one_probe():
    cb = CircuitBreaker(failure_threshold=1, cooldown_seconds=0)
    cb.record_failure()  # open immediately
    assert cb.allow_request() is True  # cooldown 0 -> half-open, this is the probe
    assert cb.state == "half-open"
    assert cb.allow_request() is False  # probe consumed
    assert cb.allow_request() is False
    cb.record_success()
    assert cb.state == "closed"
    assert cb.allow_request() is True


@pytest.mark.asyncio
async def test_cb_half_open_probe_failure_reopens():
    cb = CircuitBreaker(failure_threshold=1, cooldown_seconds=60)
    cb.record_failure()
    cb.opened_at = time.monotonic() - 70  # cooldown elapsed
    assert cb.allow_request() is True  # admitted as the single probe
    assert cb.state == "half-open"
    assert cb.allow_request() is False  # probe consumed
    cb.record_failure()
    assert cb.state == "open"
    assert cb.allow_request() is False  # fresh cooldown blocks immediate retry


@pytest.mark.asyncio
async def test_engine_counts_each_failure_exactly_once(monkeypatch):
    class FiveOhOh:
        def __init__(self, provider=None, timeout_ms=5000):
            pass

        async def fetch(self, path, params=None, method="GET", headers=None):
            return {"status": 500, "data": None}

        def normalize(self, raw):
            return None

    monkeypatch.setattr(
        "app.aggregator.get_adapter", lambda prov, timeout_ms=5000: FiveOhOh()
    )
    eng, reg = engine_with([prov("a"), prov("b")], None)
    reg.circuit_breakers = {
        "a": CircuitBreaker(failure_threshold=10, cooldown_seconds=60),
        "b": CircuitBreaker(failure_threshold=10, cooldown_seconds=60),
    }
    res = await eng.aggregate({"providerIds": ["a", "b"]})
    assert res["degraded"] is True
    assert reg.circuit_breakers["a"].consecutive_failures == 1
    assert reg.circuit_breakers["b"].consecutive_failures == 1
    assert len(reg.health_calls) == 2  # one update_health per provider


@pytest.mark.asyncio
async def test_engine_circuit_open_skips_call_without_counting():
    eng, reg = engine_with([prov("a")], None)  # call never invoked
    cb = CircuitBreaker(failure_threshold=1, cooldown_seconds=60)
    cb.record_failure()
    reg.circuit_breakers = {"a": cb}
    res = await eng.aggregate({"providerIds": ["a"]})
    assert res["degraded"] is True
    assert res["errors"][0]["error"] == "circuit open: a"
    assert cb.consecutive_failures == 1


# ---------------------------------------------------------------- sequential failover

@pytest.mark.asyncio
async def test_failover_stops_at_first_success_in_priority_order():
    order = []

    async def fake_call(record, path, params, timeout_ms):
        order.append(record["id"])
        if record["id"] == "winner":
            return result("winner", 200, {"v": 1})
        return result(record["id"], 500)

    eng, _ = engine_with(
        [prov("slow", priority=10), prov("winner", priority=1), prov("later", priority=2)],
        fake_call,
    )
    res = await eng.aggregate(
        {"providerIds": ["slow", "winner", "later"], "failover": True}
    )
    assert order == ["winner"]
    assert res["data"]["v"] == 1
    assert res["degraded"] is False
    assert res["sources"][0]["provider"] == "winner"


@pytest.mark.asyncio
async def test_failover_tries_next_when_first_fails():
    order = []

    async def fake_call(record, path, params, timeout_ms):
        order.append(record["id"])
        if record["id"] == "second":
            return result("second", 200, {"v": 2})
        return result(record["id"], 500)

    eng, _ = engine_with([prov("first", priority=1), prov("second", priority=2)], fake_call)
    res = await eng.aggregate(
        {"providerIds": ["first", "second"], "failover": True}
    )
    assert order == ["first", "second"]
    assert res["data"]["v"] == 2
    assert {s["provider"] for s in res["sources"]} == {"first", "second"}


@pytest.mark.asyncio
async def test_failover_all_fail_non_partial_errors():
    async def fake_call(record, path, params, timeout_ms):
        return result(record["id"], 500)

    eng, _ = engine_with([prov("a"), prov("b")], fake_call)
    res = await eng.aggregate(
        {"providerIds": ["a", "b"], "failover": True, "allowPartial": False}
    )
    assert res["data"] is None
    assert res["degraded"] is True
    assert {e["provider"] for e in res["errors"]} == {"a", "b"}


# ---------------------------------------------------------------- cancellation cleanup

@pytest.mark.asyncio
async def test_cancellation_does_not_leave_provider_tasks_running():
    started: list = []

    async def slow_call(record, path, params, timeout_ms):
        started.append(asyncio.current_task())
        try:
            await asyncio.sleep(30)
        except asyncio.CancelledError:
            started.remove(asyncio.current_task())
            raise
        return result(record["id"], 200, {"v": 1})

    eng, _ = engine_with([prov("a"), prov("b")], slow_call)
    task = asyncio.create_task(eng.aggregate({"providerIds": ["a", "b"]}))
    await asyncio.sleep(0.05)
    task.cancel()
    try:
        await task
    except asyncio.CancelledError:
        pass
    await asyncio.sleep(0.1)
    assert all(t.done() for t in started), "provider task leaked after cancellation"


# ---------------------------------------------------------------- no providers

@pytest.mark.asyncio
async def test_no_providers_selected():
    eng, _ = engine_with([], None)
    res = await eng.aggregate({"providerIds": []})
    assert res["data"] is None
    assert res["errors"][0]["error"] == "no providers selected"
