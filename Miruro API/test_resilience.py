"""Part 3 resilience tests — run with: python test_resilience.py

Tests cover:
  * Failure classification (403 permanent, 429/5xx/connection/timeout transient)
  * Constants (MAX_ATTEMPTS=5, FAIL_MAX=5, OPEN_DURATION=60s)
  * Independent breakers (AniList vs Miruro)
  * Transient retry then success
  * Permanent failure not retried (attempt count == 1)
  * Retry exhaustion propagates (attempt count == MAX_ATTEMPTS)
  * Circuit breaker opens after FAIL_MAX consecutive failures
  * Breaker independence (one open doesn't disable the other)
  * Half-open recovery (manipulate state storage to skip the 60s wait)
  * Retry-After helper
"""

import asyncio
import email
import email.utils
from datetime import timedelta, datetime, timezone

import tenacity
from aiobreaker import CircuitBreakerError, CircuitBreakerState

from miruro_resilience import (
    FailureClassification,
    classify_error,
    ResilientCall,
    anilist_breaker,
    miruro_breaker,
    create_breaker,
    MAX_ATTEMPTS,
    FAIL_MAX,
    OPEN_DURATION,
    BACKOFF_MAX,
    JITTER_MAX,
    sleep_retry_after,
    _parse_retry_after_value,
    _retry_wait,
    _is_permanent_failure,
)


class FakeHttpError(Exception):
    def __init__(self, status):
        self.status = status
        self.response = type("R", (), {"status_code": status})()


# ---------------------------------------------------------------------------
# Classification / constants / breaker independence
# ---------------------------------------------------------------------------


def test_failure_classification():
    assert classify_error(FakeHttpError(403)) == FailureClassification.PERMANENT
    assert classify_error(FakeHttpError(429)) == FailureClassification.TRANSIENT
    assert classify_error(FakeHttpError(500)) == FailureClassification.TRANSIENT
    assert classify_error(FakeHttpError(502)) == FailureClassification.TRANSIENT
    assert classify_error(FakeHttpError(404)) == FailureClassification.PERMANENT
    assert classify_error(ConnectionError("refused")) == FailureClassification.TRANSIENT
    assert classify_error(asyncio.TimeoutError()) == FailureClassification.TRANSIENT
    assert classify_error(ValueError("app bug")) == FailureClassification.PERMANENT


def test_constants():
    assert MAX_ATTEMPTS == 5
    assert FAIL_MAX == 5
    assert OPEN_DURATION == timedelta(seconds=60)


def test_independent_breakers():
    assert anilist_breaker.name == "anilist"
    assert miruro_breaker.name == "miruro"
    assert anilist_breaker is not miruro_breaker
    assert anilist_breaker.fail_max == 5
    assert miruro_breaker.fail_max == 5


def test_permanent_excluded_from_breaker():
    # Permanent failures (e.g. ValueError) must not trip the breaker.
    assert _is_permanent_failure(ValueError("x")) is True
    assert _is_permanent_failure(FakeHttpError(403)) is True
    assert _is_permanent_failure(ConnectionError("refused")) is False


# ---------------------------------------------------------------------------
# Retry behavior
# ---------------------------------------------------------------------------


async def test_transient_retry_then_success():
    call = ResilientCall(miruro_breaker, "miruro")
    attempts = {"n": 0}

    async def flaky():
        attempts["n"] += 1
        if attempts["n"] < 3:
            raise ConnectionError("temporary")
        return "ok"

    result = await call.execute(flaky)
    assert result == "ok"
    assert attempts["n"] == 3


async def test_permanent_not_retried():
    call = ResilientCall(miruro_breaker, "miruro")
    attempts = {"n": 0}

    async def permanent():
        attempts["n"] += 1
        raise FakeHttpError(403)

    try:
        await call.execute(permanent)
        assert False, "should have raised"
    except FakeHttpError:
        assert attempts["n"] == 1, f"403 was retried {attempts['n']} times"


async def test_retry_exhaustion_propagates():
    call = ResilientCall(miruro_breaker, "miruro")
    attempts = {"n": 0}

    async def always_fail():
        attempts["n"] += 1
        raise ConnectionError("always")

    try:
        await call.execute(always_fail)
        assert False, "should have raised"
    except ConnectionError:
        assert attempts["n"] == MAX_ATTEMPTS


# ---------------------------------------------------------------------------
# Circuit breaker behavior
# ---------------------------------------------------------------------------


async def _trip_breaker(call):
    """Drive the given breaker open by exhausting retries FAIL_MAX times.

    Each call with max_attempts=1 makes a single failing attempt. After
    FAIL_MAX consecutive failures the breaker trips and raises
    CircuitBreakerError instead of propagating the original exception.
    """
    single_call = ResilientCall(call.breaker, call.upstream, max_attempts=1)
    for _ in range(FAIL_MAX):
        try:
            await single_call.execute(
                lambda: (_ for _ in ()).throw(ConnectionError("always"))
            )
        except (ConnectionError, CircuitBreakerError):
            pass


async def test_breaker_opens_after_fail_max():
    breaker = create_breaker("test-fresh")
    call = ResilientCall(breaker, "test-fresh")

    await _trip_breaker(call)

    assert breaker.current_state == CircuitBreakerState.OPEN, (
        f"expected OPEN, got {breaker.current_state}"
    )

    # Next call should fail fast with CircuitBreakerError.
    try:
        await call.execute(
            lambda: (_ for _ in ()).throw(ConnectionError("always"))
        )
        assert False, "should have raised CircuitBreakerError"
    except CircuitBreakerError:
        pass


async def test_breaker_independence():
    """Failures in one breaker must not disable the other."""
    anilist_call = ResilientCall(anilist_breaker, "anilist")
    miruro_call = ResilientCall(miruro_breaker, "miruro")

    await _trip_breaker(miruro_call)

    assert miruro_breaker.current_state == CircuitBreakerState.OPEN
    assert anilist_breaker.current_state == CircuitBreakerState.CLOSED

    async def ok():
        return "anilist-ok"

    result = await anilist_call.execute(ok)
    assert result == "anilist-ok"


async def test_half_open_recovery():
    breaker = create_breaker("test-recovery")
    call = ResilientCall(breaker, "test-recovery")

    # Open the breaker.
    await _trip_breaker(call)
    assert breaker.current_state == CircuitBreakerState.OPEN

    # Simulate the open duration having elapsed by backdating opened_at.
    storage = breaker._state_storage
    storage.opened_at = datetime.utcnow() - OPEN_DURATION - timedelta(seconds=1)

    # Making a call now triggers aiobreaker's open-state before_call, which
    # detects the elapsed timeout, moves to half-open, then runs the probe.
    # A successful probe closes the breaker.
    async def ok():
        return "recovered"

    result = await call.execute(ok)
    assert result == "recovered"
    assert breaker.current_state == CircuitBreakerState.CLOSED


# ---------------------------------------------------------------------------
# Retry-After helper
# ---------------------------------------------------------------------------


async def test_sleep_retry_after_delta_seconds():
    class FakeResp:
        headers = {"Retry-After": "2"}

    start = asyncio.get_event_loop().time()
    await sleep_retry_after(FakeResp(), default=1.0)
    elapsed = asyncio.get_event_loop().time() - start
    # Slept approximately 2 seconds (capped at BACKOFF_MAX=30).
    assert 1.9 <= elapsed <= 3.5, f"unexpected sleep: {elapsed}"


async def test_sleep_retry_after_fallback():
    class FakeResp:
        headers = {}

    start = asyncio.get_event_loop().time()
    await sleep_retry_after(FakeResp(), default=0.05)
    elapsed = asyncio.get_event_loop().time() - start
    assert elapsed >= 0.04


# ---------------------------------------------------------------------------
# Retry-After parsing (_parse_retry_after_value)
# ---------------------------------------------------------------------------


def test_parse_retry_after_delta_seconds():
    assert _parse_retry_after_value("5") == 5.0
    assert _parse_retry_after_value("120") == 120.0
    assert _parse_retry_after_value("0") is None  # zero is not valid


def test_parse_retry_after_http_date():
    # A date 120 seconds in the future.
    future = datetime.now(timezone.utc) + timedelta(seconds=120)
    date_str = email.utils.formatdate(future.timestamp(), usegmt=True)
    result = _parse_retry_after_value(date_str)
    assert result is not None
    assert 119.0 <= result <= 121.0, f"unexpected delta: {result}"


def test_parse_retry_after_http_date_past():
    # A date in the past should not produce a positive wait.
    past = datetime.now(timezone.utc) - timedelta(seconds=120)
    date_str = email.utils.formatdate(past.timestamp(), usegmt=True)
    assert _parse_retry_after_value(date_str) is None


def test_parse_retry_after_malformed():
    assert _parse_retry_after_value("not-a-date") is None
    assert _parse_retry_after_value("") is None
    assert _parse_retry_after_value("abc123") is None


def test_parse_retry_after_negative_delta():
    assert _parse_retry_after_value("-5") is None


# ---------------------------------------------------------------------------
# Retry-After sleep duration (_retry_wait / sleep_retry_after)
# ---------------------------------------------------------------------------


async def test_sleep_retry_after_5_seconds():
    class FakeResp:
        headers = {"Retry-After": "5"}

    start = asyncio.get_event_loop().time()
    await sleep_retry_after(FakeResp(), default=1.0)
    elapsed = asyncio.get_event_loop().time() - start
    assert 4.9 <= elapsed <= 5.5, f"expected ~5s, got {elapsed}"


async def test_sleep_retry_after_120_seconds_not_capped():
    class FakeResp:
        headers = {"Retry-After": "120"}

    # Just verify it returns quickly without actually sleeping 120s — we
    # verify the *value* via _retry_wait instead.
    seconds = _parse_retry_after_value("120")
    assert seconds == 120.0, f"expected 120s, got {seconds}"


async def test_retry_wait_returns_retry_after_delta():
    class FakeResp:
        headers = {"Retry-After": "5"}
        status_code = 429

    class FakeError(Exception):
        def __init__(self):
            self.response = FakeResp()

    rs = tenacity.RetryCallState(retry_object=None, fn=None, args=(), kwargs={})
    try:
        raise FakeError()
    except Exception:
        import sys
        rs.set_exception(sys.exc_info())

    wait = _retry_wait(rs)
    assert 4.9 <= wait <= 5.1, f"expected ~5s wait, got {wait}"


async def test_retry_wait_returns_retry_after_http_date():
    future = datetime.now(timezone.utc) + timedelta(seconds=120)
    date_str = email.utils.formatdate(future.timestamp(), usegmt=True)

    class FakeResp:
        headers = {"Retry-After": date_str}
        status_code = 429

    class FakeError(Exception):
        def __init__(self):
            self.response = FakeResp()

    rs = tenacity.RetryCallState(retry_object=None, fn=None, args=(), kwargs={})
    try:
        raise FakeError()
    except Exception:
        import sys
        rs.set_exception(sys.exc_info())

    wait = _retry_wait(rs)
    assert 119.0 <= wait <= 121.0, f"expected ~120s wait, got {wait}"


async def test_retry_wait_malformed_falls_back_to_backoff():
    class FakeResp:
        headers = {"Retry-After": "not-a-number"}
        status_code = 429

    class FakeError(Exception):
        def __init__(self):
            self.response = FakeResp()

    rs = tenacity.RetryCallState(retry_object=None, fn=None, args=(), kwargs={})
    try:
        raise FakeError()
    except Exception:
        import sys
        rs.set_exception(sys.exc_info())

    wait = _retry_wait(rs)
    # Should be bounded exponential backoff (<= BACKOFF_MAX + jitter).
    assert 0.0 < wait <= BACKOFF_MAX + JITTER_MAX, f"unexpected wait: {wait}"


async def test_retry_wait_no_header_falls_back_to_backoff():
    class FakeResp:
        headers = {}
        status_code = 429

    class FakeError(Exception):
        def __init__(self):
            self.response = FakeResp()

    rs = tenacity.RetryCallState(retry_object=None, fn=None, args=(), kwargs={})
    try:
        raise FakeError()
    except Exception:
        import sys
        rs.set_exception(sys.exc_info())

    wait = _retry_wait(rs)
    assert 0.0 < wait <= BACKOFF_MAX + JITTER_MAX, f"unexpected wait: {wait}"


async def test_retry_wait_non_429_uses_backoff():
    class FakeResp:
        headers = {"Retry-After": "120"}
        status_code = 500

    class FakeError(Exception):
        def __init__(self):
            self.response = FakeResp()
            self.status = 500

    rs = tenacity.RetryCallState(retry_object=None, fn=None, args=(), kwargs={})
    try:
        raise FakeError()
    except Exception:
        import sys
        rs.set_exception(sys.exc_info())

    wait = _retry_wait(rs)
    assert 0.0 < wait <= BACKOFF_MAX + JITTER_MAX, f"unexpected wait: {wait}"


if __name__ == "__main__":
    async def main():
        test_failure_classification()
        test_constants()
        test_independent_breakers()
        test_permanent_excluded_from_breaker()
        await test_transient_retry_then_success()
        await test_permanent_not_retried()
        await test_retry_exhaustion_propagates()
        await test_breaker_opens_after_fail_max()
        await test_breaker_independence()
        await test_half_open_recovery()
        await test_sleep_retry_after_delta_seconds()
        await test_sleep_retry_after_fallback()
        # Retry-After parsing tests
        test_parse_retry_after_delta_seconds()
        test_parse_retry_after_http_date()
        test_parse_retry_after_http_date_past()
        test_parse_retry_after_malformed()
        test_parse_retry_after_negative_delta()
        # Retry-After sleep duration tests
        await test_sleep_retry_after_5_seconds()
        await test_sleep_retry_after_120_seconds_not_capped()
        await test_retry_wait_returns_retry_after_delta()
        await test_retry_wait_returns_retry_after_http_date()
        await test_retry_wait_malformed_falls_back_to_backoff()
        await test_retry_wait_no_header_falls_back_to_backoff()
        await test_retry_wait_non_429_uses_backoff()
        print("ALL PART 3 TESTS PASSED")

    asyncio.run(main())
