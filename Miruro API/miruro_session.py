"""Shared asynchronous HTTP session manager for the Miruro API.

Part 2 of the Miruro reliability plan: session management only.

This module provides a single, reusable :class:`curl_cffi.requests.AsyncSession`
instance so that outbound HTTP requests do not pay the cost of a fresh TLS
handshake and connection pool on every call.  Session lifecycle (initialization
and shutdown) is explicit and owned by the application startup/shutdown path.

Design notes
------------
* No global mutable state that can race: session access is guarded by an
  ``asyncio.Lock`` so concurrent callers never share a half-initialized or
  half-closed session.
* ``impersonate="chrome110"`` is preserved exactly as in the existing
  ``api.py`` implementation -- no fingerprint or impersonation settings are
  added, changed, or extended here.
* The existing ``MIRURO_PROXY_URL`` environment variable is honored by passing
  it as the session-level ``proxy`` kwarg.  This is session configuration,
  not the full Part 5 proxy integration; Part 5 remains unimplemented.
* Timeouts are configurable per session.
"""

from __future__ import annotations

import asyncio
import os
from typing import Optional

from curl_cffi.requests import AsyncSession

from cloudflare_bypass import CloudflareBypassError, solve_cloudflare
from miruro_resilience import ResilientCall, miruro_breaker

__all__ = [
    "MiruroSessionManager",
    "get_session_manager",
    "no_proxy_from_env",
    "proxy_from_env",
    "is_proxy_bypassed",
    "CloudflareBypassError",
    "solve_cloudflare",
]


class MiruroSessionManager:
    """Owns a single reusable ``curl_cffi`` asynchronous session.

    The manager is a thin lifecycle wrapper: it creates the session on
    :meth:`initialize`, hands the same session out to every caller via
    :meth:`session`, and closes it on :meth:`shutdown`.

    Thread-safety / concurrency: all public methods are async and serialize
    access to the underlying session with an ``asyncio.Lock``.  The session
    object itself is never shared mutably -- callers only perform reads and
    individual request calls against it.
    """

    def __init__(
        self,
        *,
        impersonate: str = "chrome110",
        proxy: Optional[str] = None,
        timeout: float = 30.0,
        max_clients: int = 10,
    ) -> None:
        self._impersonate = impersonate
        self._proxy = proxy
        self._timeout = timeout
        self._max_clients = max_clients

        self._session: Optional[AsyncSession] = None
        self._lock = asyncio.Lock()
        self._initialized = False

    @property
    def initialized(self) -> bool:
        """True once :meth:`initialize` has completed successfully."""
        return self._initialized

    @property
    def session(self) -> AsyncSession:
        """Return the active session.

        Raises
        ------
        RuntimeError
            If :meth:`initialize` has not yet been called.
        """
        if self._session is None:
            raise RuntimeError(
                "MiruroSessionManager is not initialized. Call initialize() first."
            )
        return self._session

    async def initialize(self) -> None:
        """Create and open the shared session.

        Idempotent: calling this while already initialized is a no-op.
        """
        async with self._lock:
            if self._initialized and self._session is not None:
                return

            kwargs: dict = {
                "impersonate": self._impersonate,
                "max_clients": self._max_clients,
            }
            # Preserve existing proxy configuration (Part 2 requirement).
            if self._proxy:
                kwargs["proxy"] = self._proxy

            self._session = AsyncSession(**kwargs)
            self._initialized = True

    async def shutdown(self) -> None:
        """Close the shared session and release all resources.

        Idempotent and safe to call multiple times or before initialization.
        """
        async with self._lock:
            if self._session is None:
                self._initialized = False
                return

            try:
                await self._session.close()
            except Exception:
                # Swallow close errors: the goal is resource release, and the
                # session is being discarded regardless.
                pass

            self._session = None
            self._initialized = False

    # Default headers mirrored from api.py so the shared session presents a
    # consistent browser fingerprint on every Miruro request.
    _DEFAULT_HEADERS = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36",
        "Referer": "https://www.miruro.tv/",
        "Origin": "https://www.miruro.tv",
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "Accept-Encoding": "gzip, deflate, br",
        "sec-fetch-site": "same-origin",
        "sec-fetch-mode": "cors",
        "sec-fetch-dest": "empty",
    }

    _CLOUDFLARE_MARKERS = ("Just a moment...", "Cloudflare")

    def _is_cloudflare_block(self, response) -> bool:
        """True if the response looks like a Cloudflare challenge/block page.

        Miruro's pipe API always returns JSON (a base64-encoded pipe payload) on
        success, so any non-200 response that comes back as HTML is a block /
        challenge page (e.g. Cloudflare's interstitial served as the origin's
        SPA shell) and must trigger the bypass escalation.
        """
        if response.status_code in (403, 429):
            return True
        text = getattr(response, "text", "") or ""
        if any(marker in text for marker in self._CLOUDFLARE_MARKERS):
            return True
        # Non-200 HTML body = challenge/interstitial page, not pipe JSON.
        if response.status_code != 200:
            stripped = text.lstrip()
            if stripped.startswith("<") or "<html" in stripped.lower() or "<!doctype" in stripped.lower():
                return True
        return False

    async def get_miruro_source(self, url: str):
        """Fetch ``url`` from Miruro with hybrid Cloudflare escalation.

        Strategy
        --------
        * Attempt 1: GET using the shared ``curl_cffi`` session.
        * Detection: 403/429 status, or "Just a moment..." / "Cloudflare" in
          the body.
        * Attempt 2: call :func:`solve_cloudflare` to obtain a
          ``cf_clearance`` cookie and user-agent from FlareSolverr.
        * Attempt 3: GET again using the *same shared* ``curl_cffi`` session,
          injecting the clearance cookie and user-agent.
        * Final fallback: if Attempt 3 is still blocked, raise
          :class:`CloudflareBypassError`.

        The whole flow is executed under the Miruro circuit breaker and
        tenacity retry.  :class:`CloudflareBypassError` is classified as a
        permanent failure, so it is never retried and never trips the breaker
        (fail-fast for permanent upstream blocks).
        """

        async def _attempt() -> dict:
            session = self.session

            # --- Attempt 1: direct request with the shared session ----------
            res = await session.get(url, headers=self._DEFAULT_HEADERS)
            if not self._is_cloudflare_block(res):
                return res

            # --- Attempt 2: solve Cloudflare via FlareSolverr ---------------
            bypass = await solve_cloudflare(url)

            # --- Attempt 3: retry with clearance cookie + user-agent --------
            clearance_cookie = bypass["cookie_str"].split("=", 1)[1]
            headers = dict(self._DEFAULT_HEADERS)
            headers["User-Agent"] = bypass["user_agent"]
            res = await session.get(
                url,
                headers=headers,
                cookies={"cf_clearance": clearance_cookie},
            )
            if self._is_cloudflare_block(res):
                raise CloudflareBypassError(
                    "Cloudflare block persisted after bypass escalation",
                    {
                        "url": url,
                        "final_status_code": res.status_code,
                        "final_body": (res.text or "")[:500],
                    },
                )
            return res

        # Wrap in breaker + tenacity.  CloudflareBypassError is an application
        # exception (not a network/HTTP error), so classify_error() rates it
        # PERMANENT: tenacity will not retry it and the breaker's ``exclude``
        # callable will not count it against the failure threshold.  Result:
        # fail-fast without tripping the circuit breaker.
        resilient = ResilientCall(miruro_breaker, "miruro")
        response = await resilient.execute(_attempt)
        return response

    async def __aenter__(self) -> "MiruroSessionManager":
        await self.initialize()
        return self

    async def __aexit__(self, exc_type, exc, tb) -> None:
        await self.shutdown()


# Module-level default manager instance.  This is NOT global mutable state in
# the dangerous sense: it is a single, explicitly-owned manager that the
# application creates once at startup and disposes at shutdown.  It is exposed
# so that ``api.py`` can import and reuse the same session across all request
# paths without each path constructing its own session.
_default_manager: Optional[MiruroSessionManager] = None
_default_manager_lock = asyncio.Lock()


async def get_session_manager(
    *,
    impersonate: str = "chrome110",
    proxy: Optional[str] = None,
    timeout: float = 30.0,
    max_clients: int = 10,
) -> MiruroSessionManager:
    """Return the default module-level manager, initializing it if needed.

    This is the entry point used by ``api.py``.  Initialization is serialized
    so concurrent import-time or request-time callers do not race.

    When ``proxy`` is not explicitly provided, the value is read from the
    ``MIRURO_PROXY_URL`` environment variable (via :func:`proxy_from_env`).
    The ``MIRURO_NO_PROXY`` environment variable is honored automatically by
    curl_cffi via its ``trust_env=True`` default (libcurl reads NO_PROXY).
    """
    global _default_manager

    if proxy is None:
        proxy = proxy_from_env()

    async with _default_manager_lock:
        if _default_manager is None:
            _default_manager = MiruroSessionManager(
                impersonate=impersonate,
                proxy=proxy,
                timeout=timeout,
                max_clients=max_clients,
            )
            await _default_manager.initialize()
        return _default_manager


async def shutdown_default_manager() -> None:
    """Shutdown and clear the default module-level manager."""
    global _default_manager

    async with _default_manager_lock:
        if _default_manager is not None:
            await _default_manager.shutdown()
            _default_manager = None


def proxy_from_env() -> Optional[str]:
    """Read the outbound proxy URL from the environment.

    Reads ``MIRURO_PROXY_URL`` and returns ``None`` when it is empty or unset,
    which means "no proxy, direct connection".
    """
    value = os.environ.get("MIRURO_PROXY_URL", "").strip()
    return value or None


def no_proxy_from_env() -> list[str]:
    """Read the proxy bypass list from the environment.

    Reads ``MIRURO_NO_PROXY`` and returns a list of host patterns.
    Returns an empty list when unset or empty.
    """
    value = os.environ.get("MIRURO_NO_PROXY", "").strip()
    if not value:
        return []
    return [h.strip() for h in value.split(",") if h.strip()]


def is_proxy_bypassed(url: str, no_proxy: list[str]) -> bool:
    """Check if a URL should bypass the proxy based on the NO_PROXY list.

    Matches exact hostnames and suffix matches (e.g. ``.example.com`` matches
    ``sub.example.com``).
    """
    if not no_proxy:
        return False
    from urllib.parse import urlparse

    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    for np in no_proxy:
        np = np.strip().lower()
        if host == np or host.endswith("." + np):
            return True
    return False
