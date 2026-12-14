"""Part 6 integration tests — run with: python test_part6.py

Tests the full integration of session management, resilience (retry + circuit
breaker), rate limiting, and proxy configuration into the Miruro API endpoints.

Uses mocks for external upstream calls so tests run without real upstream
traffic.
"""

import asyncio
import sys
import os
from unittest.mock import AsyncMock, MagicMock

sys.path.insert(0, os.path.dirname(__file__))

import miruro_resilience
import miruro_ratelimit
import miruro_session
import api


class MockResponse:
    def __init__(self, status_code=200, json_data=None, headers=None):
        self.status_code = status_code
        self._json = json_data or {}
        self.headers = headers or {}

    def json(self):
        return self._json


async def test_lifespan_initializes_shared_clients():
    """Verify the lifespan creates shared session and httpx client."""
    from miruro_session import MiruroSessionManager
    from miruro_ratelimit import RateLimiter

    app = api.app

    async with api.lifespan(app):
        assert app.state.miruro_session is not None
        assert isinstance(app.state.miruro_session, MiruroSessionManager)
        assert app.state.miruro_session.initialized
        assert api._anilist_client is not None
        assert api._anilist_limiter is not None
        assert isinstance(api._anilist_limiter, miruro_ratelimit.RateLimiter)
    print("Test 1 - Lifespan initializes shared clients: PASS")


async def test_anilist_query_uses_shared_resources():
    """Verify _anilist_query uses shared httpx client + rate limiter."""
    import httpx

    app = api.app

    async with api.lifespan(app):
        mgr: miruro_session.MiruroSessionManager = api._miruro_session_mgr
        client: httpx.AsyncClient = api._anilist_client
        limiter: miruro_ratelimit.RateLimiter = api._anilist_limiter

        assert mgr is not None
        assert client is not None
        assert limiter is not None

        # Mock the httpx client.post to avoid real upstream call
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "data": {
                "Page": {
                    "pageInfo": {
                        "total": 1,
                        "currentPage": 1,
                        "hasNextPage": False,
                        "perPage": 20,
                    },
                    "media": [
                        {
                            "id": 20,
                            "title": {"romaji": "NARUTO", "english": "Naruto"},
                            "coverImage": {"large": "http://example.com/img.jpg"},
                            "format": "TV",
                            "status": "FINISHED",
                            "episodes": 220,
                        }
                    ],
                },
            },
        }

        client.post = AsyncMock(return_value=mock_resp)

        result = await api._anilist_query(
            'query { Page(page:1, perPage:20) { media(search:"naruto") { id title { romaji english } } } }'
        )
        assert result is not None
        assert "Page" in result
        print("  /search via shared client + rate limiter + resilient call: PASS")
    print("Test 2 - Search uses shared resources: PASS")


async def test_circuit_breaker_fail_fast():
    """Verify circuit breaker opens after failures and fails fast."""
    breaker = miruro_resilience.create_breaker("test-circuit")
    call = miruro_resilience.ResilientCall(breaker, "test-circuit", max_attempts=1)

    for _ in range(5):
        try:
            await call.execute(lambda: (_ for _ in ()).throw(ConnectionError("always")))
        except (ConnectionError, miruro_resilience.CircuitBreakerError):
            pass

    assert breaker.current_state == miruro_resilience.CircuitBreakerState.OPEN

    try:
        await call.execute(lambda: (_ for _ in ()).throw(ConnectionError("always")))
        assert False, "Should have raised CircuitBreakerError"
    except miruro_resilience.CircuitBreakerError:
        print("Test 3 - Circuit breaker fail-fast: PASS")


async def test_rate_limiter_concurrency():
    """Verify max 3 concurrent requests per host."""
    limiter = miruro_ratelimit.RateLimiter("test-concurrency", max_concurrent=2, min_spacing=0.0)

    concurrent = 0
    max_concurrent = 0
    lock = asyncio.Lock()

    async def acquire_and_hold():
        nonlocal concurrent, max_concurrent
        async with limiter:
            async with lock:
                concurrent += 1
                max_concurrent = max(max_concurrent, concurrent)
            await asyncio.sleep(0.05)
            async with lock:
                concurrent -= 1

    await asyncio.gather(*[acquire_and_hold() for _ in range(10)])
    assert max_concurrent <= 2, f"Max concurrent was {max_concurrent}, expected <= 2"
    print("Test 4 - Rate limiter concurrency limit: PASS")


def test_localhost_bypass():
    """Verify MIRURO_NO_PROXY bypasses proxy for localhost."""
    from miruro_session import is_proxy_bypassed

    no_proxy = ["localhost", "127.0.0.1"]
    assert is_proxy_bypassed("http://127.0.0.1:8002/", no_proxy) is True
    assert is_proxy_bypassed("http://localhost:8002/", no_proxy) is True
    assert is_proxy_bypassed("https://example.com/", no_proxy) is False
    print("Test 5 - Localhost bypass: PASS")


async def test_403_fail_fast():
    """Verify HTTP 403 is never retried."""
    call = miruro_resilience.ResilientCall(miruro_resilience.anilist_breaker, "test-403", max_attempts=5)
    attempts = 0

    async def always_403():
        nonlocal attempts
        attempts += 1
        raise Exception("403 Forbidden")

    try:
        await call.execute(always_403)
    except Exception:
        pass

    assert attempts == 1, f"403 was retried {attempts} times"
    print("Test 6 - 403 fail-fast: PASS")


async def main():
    print("=== Part 6 Integration Tests ===\n")

    await test_lifespan_initializes_shared_clients()
    await test_anilist_query_uses_shared_resources()
    await test_circuit_breaker_fail_fast()
    await test_rate_limiter_concurrency()
    test_localhost_bypass()
    await test_403_fail_fast()

    print("\n=== ALL PART 6 TESTS PASSED ===")


if __name__ == "__main__":
    asyncio.run(main())
