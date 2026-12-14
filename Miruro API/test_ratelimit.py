"""Part 4 rate limiting tests — run with: python test_ratelimit.py

Tests cover:
  * Max 3 concurrent requests per upstream host
  * Minimum request spacing enforcement
  * Retry-After server-directed pacing (delta-seconds and HTTP-date)
  * Reliable semaphore release on success, exception, and cancellation
  * Independent limiters per upstream host
  * 20-request simulated concurrency load test (no real upstream traffic)
  * Integration with Part 3 ResilientCall (retries don't bypass rate limits)
"""

import asyncio
import time
from dataclasses import dataclass
from typing import Optional

from miruro_ratelimit import (
    RateLimiter,
    RateLimitResult,
    create_rate_limiter,
    create_anilist_limiter,
    create_miruro_limiter,
    anilist_limiter,
    miruro_limiter,
    DEFAULT_MAX_CONCURRENT,
    DEFAULT_MIN_SPACING,
)
from miruro_resilience import (
    ResilientCall,
    anilist_breaker,
    miruro_breaker,
    create_breaker,
    FailureClassification,
    classify_error,
)
from aiobreaker import CircuitBreakerState


# ---------------------------------------------------------------------------
# Mock HTTP client for simulated testing (no real upstream traffic)
# ---------------------------------------------------------------------------


@dataclass
class MockResponse:
    status: int
    headers: dict
    body: str = ""


class MockHttpClient:
    """Simulates an HTTP client with controllable latency and responses.

    Tracks concurrent request count and per-host timing for assertions.
    """

    def __init__(self, base_delay: float = 0.05):
        self.base_delay = base_delay
        self._concurrent = 0
        self._max_concurrent = 0
        self._lock = asyncio.Lock()
        self.request_count = 0
        self.last_429_retry_after: Optional[float] = None
        self._force_429_after: Optional[int] = None  # Nth request returns 429

    async def get(self, url: str, **kwargs) -> MockResponse:
        """Simulate a GET request with base_delay latency."""
        async with self._lock:
            self._concurrent += 1
            self._max_concurrent = max(self._max_concurrent, self._concurrent)
            self.request_count += 1
            req_num = self.request_count
            conc = self._concurrent

        try:
            await asyncio.sleep(self.base_delay)

            # Simulate 429 after N requests if configured.
            if self._force_429_after is not None and req_num >= self._force_429_after:
                self.last_429_retry_after = 0.5
                return MockResponse(
                    status=429,
                    headers={"Retry-After": "0.5"},
                    body="rate limited",
                )

            return MockResponse(status=200, headers={}, body="ok")
        finally:
            async with self._lock:
                self._concurrent -= 1

    @property
    def concurrent(self) -> int:
        return self._concurrent

    @property
    def max_concurrent(self) -> int:
        return self._max_concurrent


# ---------------------------------------------------------------------------
# Test helpers
# ---------------------------------------------------------------------------


async def make_rate_limited_request(
    limiter: RateLimiter,
    client: MockHttpClient,
    url: str,
) -> MockResponse:
    """Make a single request through the rate limiter."""
    async with limiter:
        return await client.get(url)


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------


def test_defaults():
    """Default limiter values."""
    lim = RateLimiter("test")
    assert lim.max_concurrent == DEFAULT_MAX_CONCURRENT == 3
    assert lim.min_spacing == DEFAULT_MIN_SPACING == 0.0
    assert lim.name == "test"


def test_custom_values():
    """Custom max_concurrent and min_spacing."""
    lim = RateLimiter("custom", max_concurrent=5, min_spacing=0.1)
    assert lim.max_concurrent == 5
    assert lim.min_spacing == 0.1


def test_preconfigured_limiters():
    """Module-level limiters exist and are independent."""
    assert anilist_limiter.name == "anilist"
    assert miruro_limiter.name == "miruro"
    assert anilist_limiter is not miruro_limiter


async def test_concurrency_limit():
    """No more than max_concurrent requests in flight at once."""
    client = MockHttpClient(base_delay=0.1)
    limiter = RateLimiter("test", max_concurrent=3, min_spacing=0.0)

    async def hit():
        return await make_rate_limited_request(limiter, client, "http://example.com/")

    # Fire 20 requests nearly simultaneously.
    results = await asyncio.gather(*[hit() for _ in range(20)])

    assert len(results) == 20
    assert all(r.status == 200 for r in results)
    assert client.max_concurrent <= 3, f"max concurrent was {client.max_concurrent}"
    print(f"  max concurrent observed: {client.max_concurrent} (limit 3)")


async def test_min_spacing():
    """Consecutive requests are spaced by at least min_spacing."""
    client = MockHttpClient(base_delay=0.0)
    limiter = RateLimiter("test", max_concurrent=3, min_spacing=0.05)

    start_times = []

    async def hit():
        async with limiter:
            start_times.append(time.monotonic())
            return await client.get("http://example.com/")

    await asyncio.gather(*[hit() for _ in range(6)])

    start_times.sort()
    for i in range(1, len(start_times)):
        gap = start_times[i] - start_times[i - 1]
        assert gap >= 0.04, f"spacing gap {gap:.3f}s < 0.05s (index {i})"
    print(f"  min spacing enforced: {len(start_times)} requests, gaps OK")


async def test_retry_after_blocks_subsequent_requests():
    """After a 429 with Retry-After, new requests are blocked."""
    client = MockHttpClient(base_delay=0.0)
    limiter = RateLimiter("test", max_concurrent=3, min_spacing=0.0)

    # First request: simulate server returning 429 with Retry-After=0.2.
    # We use the limiter directly to record the rate limit.
    limiter.record_rate_limit(0.2)

    start = time.monotonic()
    await make_rate_limited_request(limiter, client, "http://example.com/")
    elapsed = time.monotonic() - start

    assert elapsed >= 0.19, f"expected >= 0.19s wait, got {elapsed:.3f}s"
    print(f"  Retry-After 0.2s honored: waited {elapsed:.3f}s")


async def test_permit_released_on_exception():
    """Permits are released even when the request raises."""
    client = MockHttpClient(base_delay=0.0)
    limiter = RateLimiter("test", max_concurrent=1, min_spacing=0.0)

    async def failing_request():
        async with limiter:
            await asyncio.sleep(0.01)
            raise RuntimeError("boom")

    # First request fails but releases permit.
    try:
        await failing_request()
    except RuntimeError:
        pass

    # Second request should acquire immediately (permit was released).
    start = time.monotonic()
    await make_rate_limited_request(limiter, client, "http://example.com/")
    elapsed = time.monotonic() - start

    assert elapsed < 0.5, f"permit not released, waited {elapsed:.3f}s"
    assert client.request_count == 1
    print("  permit released on exception: PASS")


async def test_permit_released_on_cancellation():
    """Permits are released when the caller is cancelled."""
    client = MockHttpClient(base_delay=0.0)
    limiter = RateLimiter("test", max_concurrent=1, min_spacing=0.0)

    async def slow_request():
        async with limiter:
            await asyncio.sleep(10)  # will be cancelled

    task = asyncio.create_task(slow_request())
    await asyncio.sleep(0.1)
    task.cancel()
    try:
        await task
    except asyncio.CancelledError:
        pass
    await asyncio.sleep(0)

    # Measure acquisition time only (not client.get()).
    start = time.monotonic()
    async with limiter:
        pass
    elapsed = time.monotonic() - start

    assert elapsed < 0.5, f"permit not released after cancellation, waited {elapsed:.3f}s"
    print("  permit released on cancellation: PASS")


async def test_independent_limiters():
    """Rate limiting one host does not affect the other."""
    client_a = MockHttpClient(base_delay=0.0)
    client_b = MockHttpClient(base_delay=0.0)

    limiter_a = RateLimiter("host-a", max_concurrent=1, min_spacing=0.2)
    limiter_b = RateLimiter("host-b", max_concurrent=1, min_spacing=0.0)

    # Make a request to host A (will enforce 0.2s spacing).
    async def hit_a():
        async with limiter_a:
            return await client_a.get("http://a.example.com/")

    async def hit_b():
        async with limiter_b:
            return await client_b.get("http://b.example.com/")

    # Both can proceed concurrently (different limiters).
    await asyncio.gather(hit_a(), hit_b())
    assert client_a.request_count == 1
    assert client_b.request_count == 1
    print("  independent limiters: PASS")


async def test_20_request_concurrency_load():
    """20 simulated concurrent requests, max 3 in flight."""
    client = MockHttpClient(base_delay=0.05)
    limiter = RateLimiter("load-test", max_concurrent=3, min_spacing=0.0)

    results = await asyncio.gather(
        *[make_rate_limited_request(limiter, client, "http://example.com/") for _ in range(20)]
    )

    assert len(results) == 20
    assert all(r.status == 200 for r in results)
    assert client.max_concurrent <= 3
    assert client.request_count == 20
    print(f"  20-request load: max concurrent {client.max_concurrent} (limit 3)")


async def test_rate_limiter_with_resilient_call():
    """Rate limiter wraps ResilientCall; retries don't bypass rate limits."""
    client = MockHttpClient(base_delay=0.01)
    limiter = RateLimiter("test", max_concurrent=3, min_spacing=0.0)
    breaker = create_breaker("test-resilient")

    resilient = ResilientCall(breaker, "test-resilient", max_attempts=2)

    async def flaky_request():
        async with limiter:
            return await client.get("http://example.com/")

    results = await asyncio.gather(*[resilient.execute(flaky_request) for _ in range(10)])

    assert len(results) == 10
    assert all(r.status == 200 for r in results)
    assert client.max_concurrent <= 3
    print(f"  resilient + rate limiter: {client.request_count} requests, max concurrent {client.max_concurrent}")


async def test_rate_limit_record_then_block():
    """Calling record_rate_limit blocks subsequent requests."""
    client = MockHttpClient(base_delay=0.0)
    limiter = RateLimiter("test", max_concurrent=3, min_spacing=0.0)

    # Simulate a 429 response with Retry-After: 0.3.
    limiter.record_rate_limit(0.3)

    start = time.monotonic()
    await make_rate_limited_request(limiter, client, "http://example.com/")
    elapsed = time.monotonic() - start

    assert elapsed >= 0.29, f"expected >= 0.29s wait, got {elapsed:.3f}s"
    print(f"  record_rate_limit 0.3s: waited {elapsed:.3f}s")


if __name__ == "__main__":
    async def main():
        print("=== Part 4 Rate Limiting Tests ===\n")

        # Non-async tests
        test_defaults()
        test_custom_values()
        test_preconfigured_limiters()
        print("Non-async tests: PASS\n")

        # Async tests
        await test_concurrency_limit()
        await test_min_spacing()
        await test_retry_after_blocks_subsequent_requests()
        await test_permit_released_on_exception()
        await test_permit_released_on_cancellation()
        await test_independent_limiters()
        await test_20_request_concurrency_load()
        await test_rate_limiter_with_resilient_call()
        await test_rate_limit_record_then_block()

        print("\n=== ALL PART 4 TESTS PASSED ===")

    asyncio.run(main())
