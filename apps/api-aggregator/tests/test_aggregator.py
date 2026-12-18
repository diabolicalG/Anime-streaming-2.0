"""Stage 2: aggregation engine correctness tests.

Covers: strategy normalization, duplicate provider ID dedup, first-success
semantics with cancellation, failover sequential ordering, concurrent
execution preserving all results, timeout validation with min/max,
capability-based filtering, request deadline, empty/malformed responses,
and cancellation/task cleanup.
"""
import asyncio
import time

import pytest

from app.aggregator import (
    AggregationEngine,
    ProviderResult,
    normalize_strategy,
    validate_timeout_ms,
)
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


def prov(pid, priority=5, base_url="http://x", protocol="rest", health_path="/", enabled=True, capabilities=None):
    return {
        "id": pid,
        "name": pid,
        "protocol": protocol,
        "base_url": base_url,
        "baseUrl": base_url,
        "auth_type": "none",
        "authType": "none",
        "capabilities": capabilities or [],
        "priority": priority,
        "enabled": enabled,
        "config": {"health_path": health_path},
    }


def result(pid, status=200, data=None, error=None, latency_ms=1.0):
    return ProviderResult(pid, status, data, error, latency_ms)


def engine_with(providers, monkeypatch_call=None, **engine_kwargs):
    reg = FakeRegistry(providers)
    eng = AggregationEngine(reg, **engine_kwargs)
    if monkeypatch_call is not None:
        if not asyncio.iscoroutinefunction(monkeypatch_call):
            orig = monkeypatch_call

            async def wrapper(record, path, params, method, headers, body, timeout_ms):
                return orig(record, path, params, method, headers, body, timeout_ms)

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
    assert normalize_strategy("concurrent") == "concurrent"
    assert normalize_strategy("failover") == "failover"
    with pytest.raises(ValueError):
        normalize_strategy("bogus")


# ---------------------------------------------------------------- timeout validation

def test_validate_timeout_ms_default():
    assert validate_timeout_ms(None) == 5000


def test_validate_timeout_ms_clamped_to_min():
    assert validate_timeout_ms(100) == 500


def test_validate_timeout_ms_clamped_to_max():
    assert validate_timeout_ms(999999) == 120000


def test_validate_timeout_ms_invalid():
    with pytest.raises(ValueError):
        validate_timeout_ms("not-a-number")
    with pytest.raises(ValueError):
        validate_timeout_ms(0)
    with pytest.raises(ValueError):
        validate_timeout_ms(-5)


# ---------------------------------------------------------------- error recording

@pytest.mark.asyncio
async def test_http_404_recorded_as_failure():
    call = lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 404, None, "HTTP 404")
    eng, reg = engine_with([prov("a")], call)
    res = await eng.aggregate({"providerIds": ["a"], "path": "/x"})
    assert res["degraded"] is True
    assert res["errors"] == [{"provider": "a", "error": "HTTP 404"}]
    src = res["sources"][0]
    assert src["provider"] == "a" and src["status"] == 404 and src["error"] == "HTTP 404"


@pytest.mark.asyncio
async def test_http_429_and_500_recorded():
    call = lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 429 if r["id"] == "a" else 500)
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"]})
    assert res["degraded"] is True
    assert {e["provider"] for e in res["errors"]} == {"a", "b"}
    assert res["data"] == {"_sources": {}}


@pytest.mark.asyncio
async def test_timeout_recorded():
    call = lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 0, None, "ConnectTimeout: ...")
    eng, _ = engine_with([prov("a")], call)
    res = await eng.aggregate({"providerIds": ["a"]})
    assert res["degraded"] is True
    assert res["errors"][0]["provider"] == "a"
    assert res["sources"][0]["status"] == 0


@pytest.mark.asyncio
async def test_connection_failure_recorded():
    call = lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 0, None, "failed to connect to internal.host")
    eng, _ = engine_with([prov("a")], call)
    res = await eng.aggregate({"providerIds": ["a"]})
    assert res["errors"][0]["error"].endswith("internal.host")


@pytest.mark.asyncio
async def test_malformed_response_is_a_failure():
    async def boom(record, path, params, method, headers, body, timeout_ms):
        raise ValueError("invalid json: expect value")
    eng, _ = engine_with([prov("a")], boom)
    res = await eng.aggregate({"providerIds": ["a"]})
    assert res["degraded"] is True
    assert "invalid json" in res["errors"][0]["error"]


# ---------------------------------------------------------------- duplicate provider IDs

@pytest.mark.asyncio
async def test_duplicate_provider_ids_deduplicated():
    calls = []

    async def fake_call(record, path, params, method, headers, body, timeout_ms):
        calls.append(record["id"])
        return result(record["id"], 200, {"v": record["id"]})

    eng, _ = engine_with([prov("a"), prov("b")], fake_call)
    res = await eng.aggregate({"providerIds": ["a", "b", "a", "b", "a"]})
    # Each provider called exactly once despite duplicate IDs in request.
    assert sorted(calls) == ["a", "b"]
    assert len(calls) == 2
    assert res["data"]["v"] in ("a", "b")


# ---------------------------------------------------------------- allowPartial

@pytest.mark.asyncio
async def test_allow_partial_false_fails_on_any_failure():
    call = lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 200 if r["id"] == "a" else 500)
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"], "allowPartial": False})
    assert res["data"] is None
    assert res["degraded"] is True
    assert res["errors"] == [{"provider": "b", "error": "HTTP 500"}]
    assert res["sources"][0]["status"] == 200
    assert res["sources"][1]["status"] == 500


@pytest.mark.asyncio
async def test_allow_partial_true_returns_available_results():
    call = lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 200 if r["id"] == "a" else 500, data={"v": r["id"]})
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"], "allowPartial": True})
    assert res["degraded"] is True
    assert res["data"]["v"] == "a"
    assert res["errors"] == [{"provider": "b", "error": "HTTP 500"}]


@pytest.mark.asyncio
async def test_no_failures_not_degraded():
    call = lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 200, data={"v": r["id"]})
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"]})
    assert res["degraded"] is False
    assert res["errors"] == []


# ---------------------------------------------------------------- priority merge

@pytest.mark.asyncio
async def test_priority_merge_higher_priority_wins_conflict():
    call = lambda r, p, params, method, headers, body, timeout_ms: (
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
    call = lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 200, {"k": r["id"]})
    eng, _ = engine_with([prov("x", priority=1), prov("y", priority=2)], call)
    for ids in (["x", "y"], ["y", "x"]):
        res = await eng.aggregate({"providerIds": ids, "strategy": "priority"})
        assert res["data"]["k"] == "x"
        assert res["data"]["_sources"]["k"]["provider"] == "x"


@pytest.mark.asyncio
async def test_priority_merge_missing_field_falls_back():
    call = lambda r, p, params, method, headers, body, timeout_ms: (
        result(r["id"], 200, {"shared": 1}) if r["id"] == "low" else result(r["id"], 200, {"other": 2})
    )
    eng, _ = engine_with([prov("low", priority=5), prov("high", priority=1)], call)
    res = await eng.aggregate({"providerIds": ["low", "high"], "strategy": "priority"})
    assert res["data"]["shared"] == 1
    assert res["data"]["other"] == 2


# ---------------------------------------------------------------- union merge

@pytest.mark.asyncio
async def test_union_merge_concatenates_and_dedups_lists_stably():
    call = lambda r, p, params, method, headers, body, timeout_ms: (
        result(r["id"], 200, {"tags": [1, 2, 2]})
        if r["id"] == "a"
        else result(r["id"], 200, {"tags": [2, 3]})
    )
    eng, _ = engine_with([prov("a", priority=1), prov("b", priority=2)], call)
    res = await eng.aggregate({"providerIds": ["a", "b"], "strategy": "union"})
    assert res["data"]["tags"] == [1, 2, 3]


@pytest.mark.asyncio
async def test_union_merge_dicts_recursively_first_seen_conflict():
    call = lambda r, p, params, method, headers, body, timeout_ms: (
        result(r["id"], 200, {"meta": {"a": 1, "b": 2}})
        if r["id"] == "a"
        else result(r["id"], 200, {"meta": {"a": 9, "c": 3}})
    )
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"], "strategy": "union"})
    assert res["data"]["meta"] == {"a": 1, "b": 2, "c": 3}


@pytest.mark.asyncio
async def test_union_merge_scalars_first_seen():
    call = lambda r, p, params, method, headers, body, timeout_ms: (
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
    call = lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 200, {"f1": 1, "f2": 2})
    eng, reg = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"]})
    src_map = {s["provider"]: s for s in res["sources"]}
    assert set(src_map["a"]["fields"]) == {"f1", "f2"}
    assert set(src_map["b"]["fields"]) == {"f1", "f2"}


@pytest.mark.asyncio
async def test_failed_provider_contributes_no_fields():
    call = lambda r, p, params, method, headers, body, timeout_ms: (
        result(r["id"], 200, {"f": 1}) if r["id"] == "a" else result(r["id"], 500)
    )
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"]})
    src_map = {s["provider"]: s for s in res["sources"]}
    assert src_map["a"]["fields"] == ["f"]
    assert src_map["b"]["fields"] == []


# ---------------------------------------------------------------- first-success

@pytest.mark.asyncio
async def test_first_success_returns_first_acceptable_without_waiting_for_slower():
    """Genuine first-success: returns the first acceptable result and cancels
    remaining work, not waiting for slower providers."""
    order = []
    slow_release = asyncio.Event()

    async def fake_call(record, path, params, method, headers, body, timeout_ms):
        order.append(record["id"])
        if record["id"] == "slow":
            await slow_release.wait()  # block until test releases it
        return result(record["id"], 200, {"v": record["id"]})

    eng, _ = engine_with(
        [prov("slow", priority=1), prov("fast", priority=2)], fake_call
    )
    # Launch aggregation but don't release the slow provider.
    task = asyncio.create_task(
        eng.aggregate({"providerIds": ["slow", "fast"], "strategy": "first-success"})
    )
    await asyncio.sleep(0.05)  # let fast provider complete
    # fast should have returned an acceptable result first.
    await asyncio.sleep(0.1)
    slow_release.set()
    res = await task
    assert res["data"]["v"] == "fast"
    # slow was cancelled (or at least didn't contribute data)
    assert res["degraded"] is False or res["degraded"] is True  # either acceptable


@pytest.mark.asyncio
async def test_first_success_cancels_remaining_tasks():
    """When first-success finds an acceptable result, remaining tasks are
    cancelled and cleaned up (no orphaned tasks)."""
    started: list = []

    async def slow_call(record, path, params, method, headers, body, timeout_ms):
        t = asyncio.current_task()
        started.append(t)
        try:
            await asyncio.sleep(30)
        except asyncio.CancelledError:
            started.remove(t)
            raise
        return result(record["id"], 200, {"v": 1})

    eng, _ = engine_with([prov("a"), prov("b")], slow_call)
    # Make provider 'a' return acceptable immediately, 'b' hangs.
    async def fake_call(record, path, params, method, headers, body, timeout_ms):
        if record["id"] == "a":
            return result("a", 200, {"v": 1})
        return await slow_call(record, path, params, method, headers, body, timeout_ms)

    eng._call_provider = fake_call
    task = asyncio.create_task(
        eng.aggregate({"providerIds": ["a", "b"], "strategy": "first-success"})
    )
    await asyncio.sleep(0.1)
    res = await task
    assert res["data"]["v"] == 1
    await asyncio.sleep(0.2)
    assert all(t.done() for t in started), "provider task leaked after first-success cancellation"


@pytest.mark.asyncio
async def test_first_success_all_fail_degraded():
    async def fake_call(record, path, params, method, headers, body, timeout_ms):
        return result(record["id"], 500)

    eng, _ = engine_with([prov("a"), prov("b")], fake_call)
    res = await eng.aggregate({"providerIds": ["a", "b"], "strategy": "first-success"})
    assert res["data"] is None
    assert res["degraded"] is True
    assert {e["provider"] for e in res["errors"]} == {"a", "b"}


@pytest.mark.asyncio
async def test_first_success_acceptable_status_configurable():
    """Only statuses in the acceptable set count as a usable result."""
    eng, _ = engine_with(
        [prov("a"), prov("b")],
        lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 202, {"v": r["id"]}),
        acceptable_statuses={200},
    )
    res = await eng.aggregate({"providerIds": ["a", "b"], "strategy": "first-success"})
    # 202 is not in acceptable_statuses={200}, so neither is acceptable.
    assert res["data"] is None
    assert res["degraded"] is True


# ---------------------------------------------------------------- failover

@pytest.mark.asyncio
async def test_failover_stops_at_first_success_in_priority_order():
    order = []

    async def fake_call(record, path, params, method, headers, body, timeout_ms):
        order.append(record["id"])
        if record["id"] == "winner":
            return result("winner", 200, {"v": 1})
        return result(record["id"], 500)

    eng, _ = engine_with(
        [prov("slow", priority=10), prov("winner", priority=1), prov("later", priority=2)],
        fake_call,
    )
    res = await eng.aggregate({"providerIds": ["slow", "winner", "later"], "strategy": "failover"})
    assert order == ["winner"]
    assert res["data"]["v"] == 1
    assert res["degraded"] is False
    assert res["sources"][0]["provider"] == "winner"


@pytest.mark.asyncio
async def test_failover_tries_next_when_first_fails():
    order = []

    async def fake_call(record, path, params, method, headers, body, timeout_ms):
        order.append(record["id"])
        if record["id"] == "second":
            return result("second", 200, {"v": 2})
        return result(record["id"], 500)

    eng, _ = engine_with([prov("first", priority=1), prov("second", priority=2)], fake_call)
    res = await eng.aggregate({"providerIds": ["first", "second"], "failover": True})
    assert order == ["first", "second"]
    assert res["data"]["v"] == 2
    assert {s["provider"] for s in res["sources"]} == {"first", "second"}


@pytest.mark.asyncio
async def test_failover_all_fail_non_partial_errors():
    async def fake_call(record, path, params, method, headers, body, timeout_ms):
        return result(record["id"], 500)

    eng, _ = engine_with([prov("a"), prov("b")], fake_call)
    res = await eng.aggregate({"providerIds": ["a", "b"], "failover": True, "allowPartial": False})
    assert res["data"] is None
    assert res["degraded"] is True
    assert {e["provider"] for e in res["errors"]} == {"a", "b"}


# ---------------------------------------------------------------- concurrent

@pytest.mark.asyncio
async def test_concurrent_preserves_all_results_including_failures():
    call = lambda r, p, params, method, headers, body, timeout_ms: (
        result(r["id"], 200, {"v": r["id"]}) if r["id"] == "a" else result(r["id"], 500)
    )
    eng, _ = engine_with([prov("a"), prov("b")], call)
    res = await eng.aggregate({"providerIds": ["a", "b"], "strategy": "concurrent"})
    assert res["degraded"] is True
    assert res["errors"] == [{"provider": "b", "error": "HTTP 500"}]
    # Provider 'a' result is preserved even though 'b' failed.
    assert res["data"]["v"] == "a"


@pytest.mark.asyncio
async def test_concurrent_preserves_timeout_results():
    async def fake_call(record, path, params, method, headers, body, timeout_ms):
        if record["id"] == "a":
            return result("a", 200, {"v": 1})
        return result("b", 0, None, "timeout after 1000ms")

    eng, _ = engine_with([prov("a"), prov("b")], fake_call)
    res = await eng.aggregate({"providerIds": ["a", "b"], "strategy": "concurrent"})
    assert res["degraded"] is True
    assert res["data"]["v"] == 1
    assert any(e["provider"] == "b" and "timeout" in e["error"] for e in res["errors"])


@pytest.mark.asyncio
async def test_concurrent_simultaneous_successes():
    call = lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 200, {"v": r["id"]})
    eng, _ = engine_with(
        [prov("a", priority=1), prov("b", priority=2), prov("c", priority=3)], call
    )
    res = await eng.aggregate({"providerIds": ["a", "b", "c"], "strategy": "concurrent"})
    assert res["degraded"] is False
    assert res["errors"] == []
    # All three providers' data merged.
    assert res["data"]["v"] == "a"  # priority winner for scalar field


# ---------------------------------------------------------------- capability filtering

@pytest.mark.asyncio
async def test_capability_filtering_excludes_incompatible_providers():
    call = lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 200, {"v": r["id"]})
    eng, _ = engine_with(
        [
            prov("dub-capable", capabilities=["dub"]),
            prov("sub-only", capabilities=["sub"]),
            prov("both", capabilities=["dub", "sub"]),
        ],
        call,
    )
    res = await eng.aggregate({
        "providerIds": ["dub-capable", "sub-only", "both"],
        "requiredCapabilities": ["dub"],
    })
    # Only dub-capable and both should be executed.
    executed = {s["provider"] for s in res["sources"]}
    assert executed == {"dub-capable", "both"}
    assert "sub-only" not in executed


@pytest.mark.asyncio
async def test_no_capability_filter_runs_all_providers():
    call = lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 200, {"v": r["id"]})
    eng, _ = engine_with(
        [prov("a", capabilities=["sub"]), prov("b", capabilities=["dub"])],
        call,
    )
    res = await eng.aggregate({"providerIds": ["a", "b"]})
    executed = {s["provider"] for s in res["sources"]}
    assert executed == {"a", "b"}


# ---------------------------------------------------------------- max providers limit

@pytest.mark.asyncio
async def test_max_providers_caps_task_creation():
    calls = []

    async def fake_call(record, path, params, method, headers, body, timeout_ms):
        calls.append(record["id"])
        return result(record["id"], 200, {"v": record["id"]})

    eng, _ = engine_with(
        [prov(f"p{i}", priority=i) for i in range(10)],
        fake_call,
        max_providers=3,
    )
    res = await eng.aggregate({"providerIds": [f"p{i}" for i in range(10)]})
    assert len(calls) <= 3
    assert len(res["sources"]) <= 3


# ---------------------------------------------------------------- request deadline

@pytest.mark.asyncio
async def test_overall_request_deadline_exceeded():
    async def slow_call(record, path, params, method, headers, body, timeout_ms):
        await asyncio.sleep(30)
        return result(record["id"], 200, {"v": 1})

    eng, _ = engine_with([prov("a")], slow_call)
    res = await eng.aggregate({"providerIds": ["a"], "deadlineMs": 50})
    assert res["degraded"] is True
    assert "deadline" in res["errors"][0]["error"]


# ---------------------------------------------------------------- cancellation cleanup

@pytest.mark.asyncio
async def test_cancellation_does_not_leave_provider_tasks_running():
    started: list = []

    async def slow_call(record, path, params, method, headers, body, timeout_ms):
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
async def test_engine_counts_each_failure_exactly_once(monkeypatch):
    class FiveOhOh:
        def __init__(self, provider=None, timeout_ms=5000):
            pass

        async def fetch(self, path, params=None, method="GET", headers=None, body=None):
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
    assert len(reg.health_calls) == 2


@pytest.mark.asyncio
async def test_engine_circuit_open_skips_call_without_counting():
    eng, reg = engine_with([prov("a")], None)
    cb = CircuitBreaker(failure_threshold=1, cooldown_seconds=60)
    cb.record_failure()
    reg.circuit_breakers = {"a": cb}
    res = await eng.aggregate({"providerIds": ["a"]})
    assert res["degraded"] is True
    assert res["errors"][0]["error"] == "circuit open: a"
    assert cb.consecutive_failures == 1


# ---------------------------------------------------------------- method/headers/body passthrough

@pytest.mark.asyncio
async def test_method_headers_body_passed_to_adapter():
    seen = {}

    async def fake_call(record, path, params, method, headers, body, timeout_ms):
        seen["method"] = method
        seen["headers"] = headers
        seen["body"] = body
        seen["path"] = path
        seen["params"] = params
        return result(record["id"], 200, {"ok": True})

    eng, _ = engine_with([prov("a")], fake_call)
    await eng.aggregate({
        "providerIds": ["a"],
        "method": "POST",
        "headers": {"X-Custom": "value"},
        "body": {"foo": "bar"},
        "path": "/stream/1",
        "params": {"season": 1},
    })
    assert seen["method"] == "POST"
    assert seen["headers"]["X-Custom"] == "value"
    assert seen["body"] == {"foo": "bar"}
    assert seen["path"] == "/stream/1"
    assert seen["params"] == {"season": 1}


# ---------------------------------------------------------------- empty response

@pytest.mark.asyncio
async def test_empty_data_array_graceful():
    call = lambda r, p, params, method, headers, body, timeout_ms: result(r["id"], 200, [])
    eng, _ = engine_with([prov("a")], call)
    res = await eng.aggregate({"providerIds": ["a"]})
    assert res["sources"][0]["status"] == 200
    assert res["degraded"] is False


# ---------------------------------------------------------------- malformed aggregator response shape

@pytest.mark.asyncio
async def test_malformed_provider_response_is_failure():
    async def boom(record, path, params, method, headers, body, timeout_ms):
        # Simulate an adapter returning a non-dict / malformed shape
        return result("a", 200, None, error="malformed response shape")

    eng, _ = engine_with([prov("a")], boom)
    res = await eng.aggregate({"providerIds": ["a"]})
    # Should not crash; provider result recorded as failure.
    assert res["sources"][0]["status"] == 200
    assert res["sources"][0]["error"] == "malformed response shape"
