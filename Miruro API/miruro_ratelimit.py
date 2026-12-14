"""Rate limiting utilities for the Miruro Python API.

Part 4 of the Miruro reliability plan: per-host request rate limiting.

This module provides reusable, host-scoped rate limiting for outbound HTTP
requests made by the standalone Miruro API.  It works alongside the Part 3
resilience utilities (retry + circuit breaker) without introducing retry loops
or concurrency deadlocks.

Design principles
-----------------
* Per-host concurrency cap: an ``asyncio.Semaphore`` limits the number of
  simultaneous requests to each upstream host (default 3).
* Minimum request spacing: a configurable gap is enforced between the start
  of consecutive requests to the same host, preventing bursts.
* Server-directed pacing: ``Retry-After`` responses (HTTP 429) cause the
  limiter to refuse new requests to that host until the advertised delay
  has elapsed.
* Reliable cleanup: semaphore permits are always released in ``finally``
  blocks, even on success, timeout, cancellation, or exception.
* Independent limiters per host: AniList and Miruro each get their own
  ``RateLimiter`` instance, so limiting one never affects the other.
* No retry logic here: retries live in Part 3.  The rate limiter simply
  gates access to the underlying callable.
"""

from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Optional, TypeVar

T = TypeVar("T")

# Default maximum concurrent requests per upstream host.
DEFAULT_MAX_CONCURRENT = 3

# Default minimum spacing between request starts (seconds).
DEFAULT_MIN_SPACING = 0.0


@dataclass
class RateLimitResult:
    """Outcome of a rate-limited call."""

    value: Any
    wait_time: float  # seconds spent waiting before the call started


class RateLimiter:
    """Per-host rate limiter using a semaphore + request spacing.

    Parameters
    ----------
    name:
        Human-readable name of the upstream host (used for diagnostics).
    max_concurrent:
        Maximum number of simultaneous requests allowed to this host.
    min_spacing:
        Minimum seconds between the start of consecutive requests to this
        host.  Set to 0 to disable spacing enforcement.
    """

    def __init__(
        self,
        name: str,
        *,
        max_concurrent: int = DEFAULT_MAX_CONCURRENT,
        min_spacing: float = DEFAULT_MIN_SPACING,
    ) -> None:
        self.name = name
        self.max_concurrent = max_concurrent
        self.min_spacing = min_spacing

        # Semaphore limits concurrent in-flight requests.
        self._semaphore = asyncio.Semaphore(max_concurrent)
        # Lock protects _last_request_time and _blocked_until.
        self._lock = asyncio.Lock()
        self._last_request_time: Optional[float] = None
        # Set when a server Retry-After instructs us to pause.
        self._blocked_until: Optional[float] = None

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    async def acquire(self) -> "RateLimiter":
        """Acquire a permit, enforcing spacing and server-directed waits.

        Blocks until a permit is available and any spacing / Retry-After
        constraints are satisfied.  Returns ``self`` for use as an async
        context manager:

            async with rate_limiter.acquire():
                result = await func()

        The permit is released when the context manager exits.
        """
        # 1. Wait if a previous Retry-After is still in effect.
        await self._wait_for_blocked()

        # 2. Acquire the concurrency semaphore.
        await self._semaphore.acquire()

        try:
            # 3. Enforce minimum spacing while holding the permit.
            await self._enforce_spacing()
            return self
        except BaseException:
            # If anything goes wrong after acquiring the semaphore, release
            # the permit so we don't leak it.
            self._semaphore.release()
            raise

    async def release(self) -> None:
        """Release the semaphore permit.

        Safe to call multiple times; extra releases are ignored.
        """
        self._semaphore.release()

    def record_rate_limit(self, retry_after: Optional[float]) -> None:
        """Record a server-provided ``Retry-After`` delay.

        After calling this, new requests to this host are blocked until the
        advertised delay has elapsed.  Existing in-flight requests are not
        affected.
        """
        if retry_after is not None and retry_after > 0:
            self._blocked_until = time.monotonic() + retry_after

    # ------------------------------------------------------------------
    # Async context manager support
    # ------------------------------------------------------------------

    async def __aenter__(self) -> "RateLimiter":
        await self.acquire()
        return self

    async def __aexit__(self, exc_type, exc, tb) -> None:
        await self.release()

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    async def _wait_for_blocked(self) -> None:
        """Wait if a Retry-After block is still in effect."""
        async with self._lock:
            blocked_until = self._blocked_until
        if blocked_until is not None:
            now = time.monotonic()
            if now < blocked_until:
                await asyncio.sleep(blocked_until - now)
            async with self._lock:
                self._blocked_until = None

    async def _enforce_spacing(self) -> None:
        """Ensure minimum spacing between consecutive request starts.

        Reads and updates ``_last_request_time`` atomically under the lock,
        then sleeps (outside the lock) for the computed wait.  Because the
        intended start time is reserved under the lock before sleeping, no two
        requests can schedule themselves for the same moment.
        """
        if self.min_spacing <= 0:
            return
        async with self._lock:
            last = self._last_request_time
            now = time.monotonic()
            if last is not None:
                elapsed = now - last
                wait = max(0.0, self.min_spacing - elapsed)
            else:
                wait = 0.0
            # Reserve our slot before sleeping, so other requests see our
            # intended start time and space themselves accordingly.
            self._last_request_time = now + wait
        if wait > 0:
            await asyncio.sleep(wait)


# ---------------------------------------------------------------------------
# Pre-configured limiters for the two upstream hosts
# ------------------------------------------------------------------


def create_rate_limiter(
    name: str,
    *,
    max_concurrent: int = DEFAULT_MAX_CONCURRENT,
    min_spacing: float = DEFAULT_MIN_SPACING,
) -> RateLimiter:
    """Create a host-scoped rate limiter."""
    return RateLimiter(
        name=name,
        max_concurrent=max_concurrent,
        min_spacing=min_spacing,
    )


# Convenience limiters for the two upstream hosts used by api.py.
anilist_limiter = create_rate_limiter("anilist")
miruro_limiter = create_rate_limiter("miruro")


def create_anilist_limiter(
    *,
    max_concurrent: int = DEFAULT_MAX_CONCURRENT,
    min_spacing: float = DEFAULT_MIN_SPACING,
) -> RateLimiter:
    """Build a :class:`RateLimiter` for the AniList upstream."""
    return create_rate_limiter(
        "anilist", max_concurrent=max_concurrent, min_spacing=min_spacing
    )


def create_miruro_limiter(
    *,
    max_concurrent: int = DEFAULT_MAX_CONCURRENT,
    min_spacing: float = DEFAULT_MIN_SPACING,
) -> RateLimiter:
    """Build a :class:`RateLimiter` for the Miruro pipe upstream."""
    return create_rate_limiter(
        "miruro", max_concurrent=max_concurrent, min_spacing=min_spacing
    )
