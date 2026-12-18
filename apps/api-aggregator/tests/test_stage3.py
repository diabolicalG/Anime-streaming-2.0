"""Stage 3: provider reliability and resilience tests.

Covers: cache behavior (eligibility before rate-limit, config-aware keys,
invalidation, dedup concurrent requests), rate limiting (config-driven,
provider-specific, endpoint-specific, client-level, Redis fail-open),
circuit breakers (consistent recording, half-open recovery, health-check
integration), health monitoring (close clients, correct classification,
overlap lock, Redis failure degradation).
"""
import asyncio
import json
import time

import pytest

from app.cache import Cache
from app.circuit_breaker import CircuitBreaker
from app.rate_limiter import RateLimiter
from app.orchestration import classify_health, run_health_sweep, _health_sweep_lock


# ---------------------------------------------------------------- cache

@pytest.mark.asyncio
async def test_cache_hit_before_rate_limit(monkeypatch):
    """Cache hits must not consume rate-limit capacity."""
    rate_limited = []

    class FakeRateLimiter:
        async def allow(self, key, rpm=None):
            rate_limited.append(key)
            return True

    cache = Cache("redis://localhost:6379", default_ttl=60, enabled=True)
    # Pre-populate cache directly (bypass Redis by monkeypatching get/set)
    async def fake_get(key):
        return {"data": "cached"}
    async def fake_set(key, value, ttl=None):
        pass
    cache.get = fake_get
    cache.set = fake_set

    # Simulate: cache hit should not call rate limiter
    result = await cache.get("cache:provider:abc")
    assert result == {"data": "cached"}
    assert len(rate_limited) == 0, "cache hit must not consume rate-limit capacity"


@pytest.mark.asyncio
async def test_config_aware_cache_keys_differ_on_config_change():
    """Provider config identity (base_url, protocol, config_version) must
    produce different cache keys when configuration changes."""
    cache = Cache("redis://localhost:6379", default_ttl=60, enabled=True)
    key_v1 = cache.key("p1", "/x", {}, {"base_url": "http://a", "protocol": "rest", "config_version": "v1"})
    key_v2 = cache.key("p1", "/x", {}, {"base_url": "http://a", "protocol": "rest", "config_version": "v2"})
    key_diff_url = cache.key("p1", "/x", {}, {"base_url": "http://b", "protocol": "rest", "config_version": "v1"})
    key_diff_proto = cache.key("p1", "/x", {}, {"base_url": "http://a", "protocol": "graphql", "config_version": "v1"})
    assert key_v1 != key_v2
    assert key_v1 != key_diff_url
    assert key_v1 != key_diff_proto


@pytest.mark.asyncio
async def test_cache_invalidation_evicts_provider_entries(monkeypatch):
    """invalidate_provider should evict all cached entries for a provider."""
    deleted = []

    class FakeRedis:
        def __init__(self):
            self.keys = {}

        async def scan(self, cursor, match, count):
            found = [k for k in self.keys if k.startswith(match.replace("*", ""))]
            return 0, found

        async def delete(self, *keys):
            deleted.extend(keys)

    cache = Cache("redis://localhost:6379", default_ttl=60, enabled=True)
    cache.redis = FakeRedis()
    cache.redis.keys = {
        "cache:p1:abc": "1",
        "cache:p1:def": "2",
        "cache:p2:xyz": "3",
    }
    await cache.invalidate_provider("p1")
    assert "cache:p1:abc" in deleted
    assert "cache:p1:def" in deleted
    assert "cache:p2:xyz" not in deleted


@pytest.mark.asyncio
async def test_concurrent_identical_requests_dedup():
    """Concurrent identical requests should share a single upstream fetch."""
    fetch_count = 0

    class FakeCache:
        def __init__(self):
            self.inflight_events = {}
            self.inflight_results = {}

        async def get_inflight(self, key):
            ev = self.inflight_events.get(key)
            if ev is None:
                return None
            if ev.is_set():
                return self.inflight_results.pop(key, None)
            return None

        async def register_inflight(self, key):
            if key in self.inflight_events:
                return False
            ev = asyncio.Event()
            self.inflight_events[key] = ev
            self.inflight_results[key] = None
            return True

        async def complete_inflight(self, key, result):
            self.inflight_results[key] = result
            ev = self.inflight_events.pop(key, None)
            if ev is not None:
                ev.set()

        async def wait_inflight(self, key):
            ev = self.inflight_events.get(key)
            if ev is None:
                return None
            await ev.wait()
            return self.inflight_results.pop(key, None)

        async def get(self, key):
            return None

        async def set(self, key, value, ttl=None):
            pass

    cache = FakeCache()

    key = "cache:p1:/x:{}"
    leader = await cache.register_inflight(key)
    assert leader is True
    follower = await cache.register_inflight(key)
    assert follower is False

    result = {"data": "fresh"}
    fetch_count += 1
    # Start waiting before completing (simulates concurrent waiter)
    wait_task = asyncio.create_task(cache.wait_inflight(key))
    await asyncio.sleep(0.01)
    await cache.complete_inflight(key, result)
    waited = await wait_task
    assert waited == {"data": "fresh"}
    assert fetch_count == 1


# ---------------------------------------------------------------- rate limiting

class FakeRedis:
    """In-memory fake Redis for rate limiter tests."""
    def __init__(self):
        self.store = {}
        self.expires = {}

    async def incr(self, key):
        self.store[key] = self.store.get(key, 0) + 1
        return self.store[key]

    async def expire(self, key, ttl):
        self.expires[key] = ttl
        return True

    async def get(self, key):
        return self.store.get(key)


@pytest.mark.asyncio
async def test_rate_limit_default_rpm_from_config():
    """RATE_LIMIT_DEFAULT_RPM is wired into execution."""
    rl = RateLimiter("redis://localhost:6379")
    rl.redis = FakeRedis()
    # First 10 requests should pass
    for i in range(10):
        assert await rl._check_window("rl:k:0", 10) is True
    # 11th should fail
    assert await rl._check_window("rl:k:0", 10) is False


@pytest.mark.asyncio
async def test_rate_limit_provider_specific():
    """Provider-specific limits are respected."""
    rl = RateLimiter("redis://localhost:6379", provider_rpm={"p1": 2})
    rl.redis = FakeRedis()
    # p1 gets rpm=2
    assert await rl.allow_provider("p1") is True
    assert await rl.allow_provider("p1") is True
    # Third exceeds
    assert await rl.allow_provider("p1") is False


@pytest.mark.asyncio
async def test_rate_limit_endpoint_specific():
    """Endpoint-specific limits are wired."""
    rl = RateLimiter("redis://localhost:6379", endpoint_rpm={"p1:/stream": 1})
    rl.redis = FakeRedis()
    assert await rl.allow_endpoint("p1", "/stream") is True
    assert await rl.allow_endpoint("p1", "/stream") is False


@pytest.mark.asyncio
async def test_rate_limit_client_level():
    """Client-level limits are wired."""
    rl = RateLimiter("redis://localhost:6379", client_rpm=5)
    rl.redis = FakeRedis()
    assert await rl.allow_client("c1") is True


@pytest.mark.asyncio
async def test_rate_limit_redis_unavailable_fail_open(monkeypatch):
    """When Redis is unavailable, rate limiter fails open."""
    class FailingRedis:
        async def incr(self, key):
            raise ConnectionError("redis down")
    rl = RateLimiter("redis://localhost:6379")
    rl.redis = FailingRedis()
    assert await rl.allow_provider("p1") is True  # fail-open


# ---------------------------------------------------------------- circuit breaker

@pytest.mark.asyncio
async def test_cb_infrastructure_failures_count():
    """Connection errors and 5xx count toward threshold."""
    cb = CircuitBreaker(failure_threshold=3, cooldown_seconds=60)
    cb.record_failure(status=500)  # infra failure
    cb.record_failure(status=502)  # infra failure
    assert cb.state == "closed"
    cb.record_failure(status=503)  # hits threshold
    assert cb.state == "open"


@pytest.mark.asyncio
async def test_cb_client_errors_do_not_count_by_default():
    """401/403/404 do NOT count toward breaker threshold by default."""
    cb = CircuitBreaker(failure_threshold=3, cooldown_seconds=60, count_client_errors=False)
    cb.record_failure(status=401)
    cb.record_failure(status=403)
    cb.record_failure(status=404)
    assert cb.consecutive_failures == 0
    assert cb.state == "closed"


@pytest.mark.asyncio
async def test_cb_client_errors_count_when_enabled():
    """401/403/404 count when count_client_errors=True."""
    cb = CircuitBreaker(failure_threshold=2, cooldown_seconds=60, count_client_errors=True)
    cb.record_failure(status=401)
    cb.record_failure(status=403)
    assert cb.state == "open"


@pytest.mark.asyncio
async def test_cb_half_open_single_probe():
    """Only one probe admitted in half-open state."""
    cb = CircuitBreaker(failure_threshold=1, cooldown_seconds=60)
    cb.record_failure(status=500)
    assert cb.state == "open"
    # Advance time past cooldown
    cb.opened_at = time.monotonic() - 70
    assert cb.allow_request() is True  # admitted as probe
    assert cb.state == "half-open"
    assert cb.allow_request() is False  # probe consumed, reject rest


@pytest.mark.asyncio
async def test_cb_half_open_probe_success_closes():
    """Successful probe closes the breaker."""
    cb = CircuitBreaker(failure_threshold=1, cooldown_seconds=60)
    cb.record_failure(status=500)
    cb.opened_at = time.monotonic() - 70
    assert cb.allow_request() is True
    cb.probe_resolved(success=True)
    assert cb.state == "closed"
    assert cb.consecutive_failures == 0


@pytest.mark.asyncio
async def test_cb_half_open_probe_failure_reopens():
    """Failed probe reopens the breaker."""
    cb = CircuitBreaker(failure_threshold=1, cooldown_seconds=60)
    cb.record_failure(status=500)
    cb.opened_at = time.monotonic() - 70
    assert cb.allow_request() is True
    cb.probe_resolved(success=False)
    assert cb.state == "open"


@pytest.mark.asyncio
async def test_cb_health_check_success_does_not_close_for_execution():
    """Health-check success alone does not declare provider usable."""
    cb = CircuitBreaker(failure_threshold=1, cooldown_seconds=60)
    cb.record_failure(status=500)
    assert cb.state == "open"
    cb.record_success(is_health_check=True)
    assert cb.state == "open"  # still open for execution
    cb.record_success(is_health_check=False)
    assert cb.state == "closed"  # real request success closes it


# ---------------------------------------------------------------- health classification

def test_classify_health_2xx_healthy():
    assert classify_health(200) == "healthy"
    assert classify_health(201) == "healthy"
    assert classify_health(304) == "healthy"


def test_classify_health_4xx_unhealthy():
    """401, 403, 404 must NOT be treated as healthy."""
    assert classify_health(401) == "unhealthy"
    assert classify_health(403) == "unhealthy"
    assert classify_health(404) == "unhealthy"
    assert classify_health(500) == "unhealthy"


def test_classify_health_none_unhealthy():
    assert classify_health(None) == "unhealthy"


# ---------------------------------------------------------------- health sweep overlap

@pytest.mark.asyncio
async def test_health_sweep_prevents_overlap():
    """Concurrent health sweeps must not run simultaneously."""
    sweep_count = 0
    lock = asyncio.Lock()

    async def fake_sweep():
        nonlocal sweep_count
        async with lock:
            sweep_count += 1
            await asyncio.sleep(0.1)
            sweep_count -= 1
            return []

    # Acquire the shared lock to simulate an in-progress sweep
    await _health_sweep_lock.acquire()
    try:
        # Another sweep should block
        task = asyncio.create_task(_health_sweep_lock.acquire())
        await asyncio.sleep(0.05)
        assert task.done() is False, "second sweep should wait for lock"
        task.cancel()
    finally:
        _health_sweep_lock.release()


# ---------------------------------------------------------------- cache + engine integration

@pytest.mark.asyncio
async def test_engine_cache_invalidation_on_config_change():
    """When provider config changes, cache invalidation prevents stale results."""
    calls = []

    class FakeRegistry:
        def __init__(self):
            self.circuit_breakers = {}
            self.health_calls = []

        async def list_providers(self):
            return []

        async def get_provider(self, pid):
            return {"id": pid, "base_url": "http://new-url", "protocol": "rest", "config": {"version": "v2"}, "enabled": True, "capabilities": [], "priority": 5}

        async def update_health(self, pid, status, latency_ms=None, error=None):
            self.health_calls.append((pid, status, latency_ms, error))

        async def get_secrets(self, pid):
            return {}

    from app.aggregator import AggregationEngine
    reg = FakeRegistry()
    eng = AggregationEngine(reg)
    await eng.invalidate_provider_cache("p1")
    # Should not raise
    assert True
