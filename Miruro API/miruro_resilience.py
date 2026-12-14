"""Resilience utilities for the Miruro Python API.

Part 3 of the Miruro reliability plan: retry, backoff, and circuit breaking.

This module provides reusable, host-scoped resilience wrapping for outbound
HTTP requests made by the standalone Miruro API.  It is intentionally
protocol-agnostic: callers pass an async callable, and the module applies
retry + circuit-breaking around it.

Design principles
-----------------
* Bounded retries: exponential backoff with jitter, a maximum attempt count,
  and respect for ``Retry-After`` on HTTP 429.
* Circuit breaker: opens after five consecutive eligible failures, stays open
  for 60 seconds, allows one controlled half-open recovery probe, and closes
  on success.  Failure counters reset after a successful request.
* Independent breakers per upstream host: AniList and Miruro each get their
  own breaker, so failures in one never disable the other.
* HTTP 403 is never retried — it is classified as a permanent upstream access
  error, and it is also excluded from circuit-breaker counting.
* No proxy rotation, identity manipulation, or anti-bot circumvention.
* Preserves existing ``impersonation="chrome110"`` exactly.
"""

from __future__ import annotations

import asyncio
import email.utils
import random
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, Optional, TypeVar

import tenacity
from aiobreaker import CircuitBreaker, CircuitBreakerError, CircuitBreakerState
from curl_cffi import requests as curl_cffi_requests

__all__ = [
    "FailureClassification",
    "classify_error",
    "ResilientCall",
    "create_anilist_breaker",
    "create_miruro_breaker",
    "retryable",
    "sleep_retry_after",
    "anilist_breaker",
    "miruro_breaker",
    "anilist_resilient",
    "miruro_resilient",
]

T = TypeVar("T")

# ---------------------------------------------------------------------------
# Failure classification
# ---------------------------------------------------------------------------


class FailureClassification:
    """How an error should be treated by the resilience layer."""

    TRANSIENT = "transient"      # eligible for retry and breaker counting
    PERMANENT = "permanent"      # not retried, not counted by breaker


def classify_error(error: BaseException) -> str:
    """Classify an exception as transient or permanent.

    Transient (retryable, breaker-counting):
      * network/connection errors (curl_cffi CurlError, timeouts, etc.)
      * eligible 5xx responses
      * HTTP 429 (rate-limited)

    Permanent (not retried, not breaker-counted):
      * HTTP 403 (upstream access denied -- never retried)
      * other 4xx client errors
      * non-HTTP application exceptions that are not network failures
    """
    exc_name = type(error).__module__ + "." + type(error).__qualname__
    error_str = str(error)

    # curl_cffi raises ConnectionError for connection failures; CurlError for
    # curl-level failures.
    if (
        "ConnectionError" in exc_name
        or "CurlError" in exc_name
        or "ConnectError" in exc_name
    ):
        return FailureClassification.TRANSIENT

    # Timeouts.
    if "Timeout" in exc_name or "timeout" in error_str.lower():
        return FailureClassification.TRANSIENT

    # httpx / curl_cffi HTTPStatusError carries a response with status_code.
    response = getattr(error, "response", None)
    if response is not None:
        status = getattr(response, "status_code", None)
        if status is not None:
            if status == 403:
                return FailureClassification.PERMANENT
            if status == 429:
                return FailureClassification.TRANSIENT
            if 500 <= status < 600:
                return FailureClassification.TRANSIENT
            if 400 <= status < 500:
                return FailureClassification.PERMANENT

    # Anything else: treat as permanent to avoid unbounded retrying of
    # programming or application errors.
    return FailureClassification.PERMANENT


# ---------------------------------------------------------------------------
# Retry policy (tenacity)
# ---------------------------------------------------------------------------

#: Maximum number of total attempts (1 initial + retries).
MAX_ATTEMPTS = 5

#: Base backoff in seconds.
BACKOFF_BASE = 1.0

#: Maximum backoff in seconds.
BACKOFF_MAX = 30.0

#: Jitter range added to each backoff.
JITTER_MAX = 2.0

#: 5xx statuses eligible for retry.
RETRYABLE_5XX = frozenset({500, 502, 503, 504})


def _parse_retry_after_value(value: str) -> Optional[float]:
    """Parse a ``Retry-After`` header value.

    Supports both formats:

    * Delta-seconds (e.g. ``"120"``)
    * HTTP-date (e.g. ``"Wed, 21 Oct 2015 07:28:00 GMT"``)

    Returns the number of seconds to wait, or ``None`` if the value cannot
    be parsed.  The returned value is *not* capped at ``BACKOFF_MAX`` — the
    server-requested waiting period is honored in full.
    """
    # Try delta-seconds first.
    try:
        seconds = float(value)
        if seconds > 0:
            return seconds
    except (TypeError, ValueError):
        pass

    # Try HTTP-date.
    try:
        parsed_date = email.utils.parsedate_to_datetime(value)
        if parsed_date is not None:
            now = datetime.now(timezone.utc)
            delta = (parsed_date - now).total_seconds()
            if delta > 0:
                return delta
    except (TypeError, ValueError, OverflowError, OSError):
        pass

    return None


def _retry_wait(retry_state: tenacity.RetryCallState) -> float:
    """Wait strategy: honor ``Retry-After`` on HTTP 429, else bounded backoff.

    When the last response was a 429 with a valid ``Retry-After`` header,
    the server-requested delay is returned in full (it is *not* capped at
    ``BACKOFF_MAX``).  Otherwise, exponential backoff with jitter is used,
    bounded at ``BACKOFF_MAX``.
    """
    outcome = retry_state.outcome
    if outcome is not None and outcome.failed:
        exception = outcome.exception()
        response = getattr(exception, "response", None)
        if response is not None:
            status = getattr(response, "status_code", None)
            if status == 429:
                headers = getattr(response, "headers", None)
                if headers:
                    retry_after = headers.get("Retry-After") or headers.get(
                        "retry-after"
                    )
                    if retry_after:
                        seconds = _parse_retry_after_value(retry_after)
                        if seconds is not None and seconds > 0:
                            return seconds

    # Fall back to bounded exponential backoff + jitter.
    return (
        tenacity.wait_exponential(
            multiplier=BACKOFF_BASE, max=BACKOFF_MAX, exp_base=2
        )(retry_state)
        + random.uniform(0, JITTER_MAX)
    )


def _before_sleep(retry_state: tenacity.RetryCallState) -> None:
    """Hook executed before each retry sleep (kept minimal, no logging)."""
    pass


def _retry_if_transient(retry_state: tenacity.RetryCallState) -> bool:
    """tenacity retry predicate: only retry transient failures."""
    outcome = retry_state.outcome
    if outcome is None:
        return False
    if outcome.failed:
        exception = outcome.exception()
        return classify_error(exception) == FailureClassification.TRANSIENT
    return False


def retryable(
    *,
    max_attempts: int = MAX_ATTEMPTS,
    base: float = BACKOFF_BASE,
    maximum: float = BACKOFF_MAX,
) -> Callable[[Callable[..., Awaitable[T]]], Callable[..., Awaitable[T]]]:
    """Decorator factory: wrap an async function with tenacity retry.

    Uses exponential backoff with jitter.  Respects ``Retry-After`` on HTTP 429
    by sleeping the advertised duration when present.  Never retries permanent
    failures (including HTTP 403).
    """

    def decorator(
        func: Callable[..., Awaitable[T]],
    ) -> Callable[..., Awaitable[T]]:
        retryer = tenacity.AsyncRetrying(
            stop=tenacity.stop_after_attempt(max_attempts),
            wait=_retry_wait,
            retry=_retry_if_transient,
            before_sleep=_before_sleep,
            reraise=True,
        )

        async def wrapper(*args, **kwargs):
            return await retryer(func, *args, **kwargs)

        return wrapper

    return decorator


async def sleep_retry_after(response: Any, default: float = 1.0) -> None:
    """Sleep for the duration advertised in ``Retry-After`` (or default).

    The ``Retry-After`` header may be an HTTP-date or a delta-seconds integer.
    When a valid value is present, the server-requested waiting period is
    honored in full (it is *not* capped at ``BACKOFF_MAX``).
    """
    retry_after = None
    headers = getattr(response, "headers", None)
    if headers is not None:
        retry_after = headers.get("Retry-After") or headers.get("retry-after")

    if retry_after is None:
        await asyncio.sleep(default)
        return

    seconds = _parse_retry_after_value(retry_after)
    if seconds is not None and seconds > 0:
        await asyncio.sleep(seconds)
        return

    await asyncio.sleep(default)


# ---------------------------------------------------------------------------
# Circuit breakers (one per upstream host)
# ---------------------------------------------------------------------------

#: Consecutive eligible failures before opening.
FAIL_MAX = 5

#: How long the breaker stays open before allowing a half-open probe.
OPEN_DURATION = timedelta(seconds=60)


def _is_permanent_failure(exception: BaseException) -> bool:
    """Predicate used as the breaker ``exclude`` callable.

    Permanent failures (HTTP 403, other 4xx, application errors) are excluded
    from circuit-breaker counting so they never increment the failure counter
    or trip the breaker.
    """
    return classify_error(exception) == FailureClassification.PERMANENT


def create_breaker(name: str) -> CircuitBreaker:
    """Create a host-scoped circuit breaker.

    Permanent failures are excluded via the ``exclude`` callable so they never
    increment the failure counter or trip the breaker.
    """
    return CircuitBreaker(
        fail_max=FAIL_MAX,
        timeout_duration=OPEN_DURATION,
        exclude=[_is_permanent_failure],
        name=name,
    )


# Convenience breakers for the two upstream hosts used by api.py.
anilist_breaker = create_breaker("anilist")
miruro_breaker = create_breaker("miruro")


def create_anilist_breaker() -> CircuitBreaker:
    """Circuit breaker for the AniList upstream."""
    return create_breaker("anilist")


def create_miruro_breaker() -> CircuitBreaker:
    """Circuit breaker for the Miruro pipe upstream."""
    return create_breaker("miruro")


# ---------------------------------------------------------------------------
# Resilient call wrapper
# ---------------------------------------------------------------------------

@dataclass
class ResilientResult:
    """Outcome of a resilient call."""

    value: Any
    attempts: int
    circuit_state: str
    upstream: str


class ResilientCall:
    """Wrap an async callable with retry + circuit breaking.

    Parameters
    ----------
    breaker:
        The :class:`aiobreaker.CircuitBreaker` for this upstream host.
    upstream:
        Human-readable name of the upstream (used for diagnostics).
    """

    def __init__(
        self,
        breaker: CircuitBreaker,
        upstream: str,
        max_attempts: int = MAX_ATTEMPTS,
    ) -> None:
        self.breaker = breaker
        self.upstream = upstream
        self.max_attempts = max_attempts

    async def execute(
        self,
        func: Callable[..., Awaitable[T]],
        *args,
        **kwargs,
    ) -> T:
        """Execute ``func`` under retry + circuit-breaker protection.

        Raises
        ------
        CircuitBreakerError
            If the circuit is open (and its timeout has not elapsed).
        The original exception
            If all retries are exhausted or the failure is permanent.
        """
        # Build the tenacity retryer once per call so that max_attempts is
        # respected and backoff/jitter are applied between attempts.
        retryer = tenacity.AsyncRetrying(
            stop=tenacity.stop_after_attempt(self.max_attempts),
            wait=_retry_wait,
            retry=_retry_if_transient,
            before_sleep=_before_sleep,
            reraise=True,
        )

        async def _attempt() -> T:
            # tenacity runs the full retry loop here: permanent failures are
            # re-raised immediately; transient failures are retried up to
            # max_attempts.
            return await retryer(func, *args, **kwargs)

        try:
            # breaker.call_async runs _attempt once.  The aiobreaker state
            # machine handles open/half-open transitions (including the
            # timeout-based move to half-open for a recovery probe).  If
            # _attempt raises (permanent failure or exhausted retries), the
            # breaker counts the failure (unless excluded via the ``exclude``
            # callable).  On success, the breaker resets its counter.
            result = await self.breaker.call_async(_attempt)
            return result
        except CircuitBreakerError:
            raise
        except Exception:
            # The breaker recorded a failure.  Permanent failures were
            # already re-raised by tenacity without retrying; transient
            # ones that exhausted retries arrive here and propagate.
            raise


# Convenience factories for the two upstream hosts used by api.py.


def anilist_resilient(
    max_attempts: int = MAX_ATTEMPTS,
) -> ResilientCall:
    """Build a :class:`ResilientCall` for the AniList upstream."""
    return ResilientCall(anilist_breaker, "anilist", max_attempts=max_attempts)


def miruro_resilient(
    max_attempts: int = MAX_ATTEMPTS,
) -> ResilientCall:
    """Build a :class:`ResilientCall` for the Miruro pipe upstream."""
    return ResilientCall(miruro_breaker, "miruro", max_attempts=max_attempts)
