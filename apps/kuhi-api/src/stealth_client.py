import asyncio
from typing import Optional, Dict, Any

import curl_cffi
import httpx
import wreq
from tenacity.asyncio import AsyncRetrying
from aiobreaker import CircuitBreaker
from wreq import Emulation


# --- Custom Exceptions ---

class StealthFetchError(Exception):
    """Raised when all stealth fetch attempts fail."""
    pass


# --- StealthSession ---

class StealthSession:
    """Unified stealth HTTP client using wreq, curl_cffi, and FlareSolverr escalation."""

    def __init__(self) -> None:
        # wreq with Chrome 149 TLS fingerprint (BoringSSL, JA3/JA4)
        self._wreq_client = wreq.Client(emulation=Emulation.Chrome149)
        # curl_cffi with same fingerprint as fallback
        self._curl_session = curl_cffi.requests.AsyncSession(impersonate="chrome149")
        # FlareSolverr endpoint
        self._flare_url = "http://127.0.0.1:8191/v1"
        # Circuit breaker for Cloudflare-solving requests
        self._breaker = CircuitBreaker(fail_max=5, timeout_duration=120)
        # Retry configuration
        self._stop = stop_after_attempt(3) if False else None
        # Use simple retry config
        from tenacity import stop_after_attempt, wait_random_exponential
        self._stop = stop_after_attempt(3)
        self._wait = wait_random_exponential(multiplier=1, min=0.5, max=5)

    # ── Cloudflare Solver ──────────────────────────────────────────────

    async def solve_cloudflare(self, url: str) -> Optional[str]:
        """POST the URL to FlareSolverr and extract the cf_clearance cookie.

        Returns the cookie value if successful, else None.
        """
        try:
            async with httpx.AsyncClient(timeout=30.0) as client:
                resp = await client.post(
                    self._flare_url,
                    json={"cmd": "crawl_url", "url": url, "http_method": "GET"},
                    timeout=60.0,
                )
                if resp.status_code != 200:
                    return None
                data = resp.json()
                # FlareSolverr returns the page result; cookies are in the response
                if isinstance(data, dict) and "cookies" in data:
                    cookies = data["cookies"]
                    if isinstance(cookies, dict) and "cf_clearance" in cookies:
                        return cookies["cf_clearance"]
                # Also check raw headers
                if isinstance(data, dict) and "headers" in data:
                    hdrs = data["headers"]
                    if isinstance(hdrs, dict) and "set-cookie" in hdrs:
                        sc = hdrs["set-cookie"]
                        if isinstance(sc, str):
                            for part in sc.split(";"):
                                if part.strip().startswith("cf_clearance"):
                                    return part.strip().split("=")[1]
                return None
        except Exception:
            return None

# ── Internal request helpers ─────────────────────────────────────────

    async def _wreq_get(self, url: str, headers: Optional[Dict[str, str]] = None):
        """Perform a GET via wreq. Raises on non-200 or Cloudflare HTML.

        Returns (response, text) tuple.
        """
        r = await self._wreq_client.get(url, headers=headers)
        status_code = r.status.as_int()
        if status_code != 200:
            raise RuntimeError(f"wreq status {status_code}")
        # Get text content and raw bytes (bytes stay intact for binary segments)
        text = await r.text()
        try:
            body_bytes = await r.bytes()
        except Exception:
            body_bytes = text.encode("utf-8", "surrogateescape")
        # Reject Cloudflare challenge pages early
        body_lower = text.lower()
        if "cloudflare" in body_lower or "just a moment" in body_lower or "cf-challenge" in body_lower:
            raise RuntimeError("Cloudflare challenge detected by wreq")
        # Convert headers
        headers_dict = {}
        for k, v in r.headers:
            key = bytes(k).decode('utf-8', errors='replace') if isinstance(k, (bytes, memoryview)) else str(k)
            val = bytes(v).decode('utf-8', errors='replace') if isinstance(v, (bytes, memoryview)) else str(v)
            headers_dict[key] = val
        return r, text, headers_dict, body_bytes

    async def _curl_get(self, url: str, headers: Optional[Dict[str, str]] = None):
        """Perform a GET via curl_cffi AsyncSession."""
        r = await self._curl_session.get(url, headers=headers)
        return r

    async def _wreq_post(self, url: str, headers: Optional[Dict[str, str]] = None, json: Any = None):
        """Perform a POST via wreq. Raises on non-200 or Cloudflare HTML."""
        r = await self._wreq_client.post(url, headers=headers, json=json)
        status_code = r.status.as_int()
        if status_code != 200:
            raise RuntimeError(f"wreq status {status_code}")
        # Get text content and raw bytes (bytes stay intact for binary segments)
        text = await r.text()
        try:
            body_bytes = await r.bytes()
        except Exception:
            body_bytes = text.encode("utf-8", "surrogateescape")
        # Reject Cloudflare challenge pages early
        body_lower = text.lower()
        if "cloudflare" in body_lower or "just a moment" in body_lower or "cf-challenge" in body_lower:
            raise RuntimeError("Cloudflare challenge detected by wreq")
        # Convert headers
        headers_dict = {}
        for k, v in r.headers:
            key = bytes(k).decode('utf-8', errors='replace') if isinstance(k, (bytes, memoryview)) else str(k)
            val = bytes(v).decode('utf-8', errors='replace') if isinstance(v, (bytes, memoryview)) else str(v)
            headers_dict[key] = val
        return r, text, headers_dict, body_bytes

    async def _curl_post(self, url: str, headers: Optional[Dict[str, str]] = None, json: Any = None):
        """Perform a POST via curl_cffi AsyncSession."""
        r = await self._curl_session.post(url, headers=headers, json=json)
        return r

    # ── Public API ─────────────────────────────────────────────────────

    async def fetch_with_escalation(
        self,
        url: str,
        method: str = "GET",
        headers: Optional[Dict[str, str]] = None,
        **kwargs: Any,
    ) -> Dict[str, Any]:
        """4-stage stealth fetch sequence.

        Stage 1: wreq request
        Stage 2: curl_cffi request
        Stage 3: FlareSolverr escalation + retry with wreq + cookie
        Stage 4: Fail fast if circuit breaker open
        """
        # Fast-fail if circuit breaker is OPEN
        from aiobreaker.state import CircuitBreakerState
        if self._breaker.current_state == CircuitBreakerState.OPEN:
            raise StealthFetchError("Circuit breaker is OPEN; failing fast.")

        # Stage 1: Attempt with wreq
        try:
            retrying = AsyncRetrying(stop=self._stop, wait=self._wait, reraise=True)
            async for attempt in retrying:
                try:
                    with attempt:
                        if method.upper() == "POST":
                            r, text, headers_dict, body_bytes = await self._wreq_post(url, headers=headers, json=kwargs.get('json'))
                        else:
                            r, text, headers_dict, body_bytes = await self._wreq_get(url, headers=headers)
                        status = r.status.as_int()
                        # Success: return standardized dict
                        return {
                            "status": status,
                            "content": text,
                            "content_bytes": body_bytes,
                            "headers": headers_dict,
                        }
                except RuntimeError:
                    # wreq failed – could be 403/429 or Cloudflare page
                    raise
        except RuntimeError as e:
            # wreq failed – could be 403/429 or Cloudflare page
            err_msg = str(e)
            is_cloudflare = "Cloudflare challenge" in err_msg

            # Stage 2: Retry with curl_cffi
            try:
                retrying = AsyncRetrying(stop=self._stop, wait=self._wait, reraise=True)
                async for attempt in retrying:
                    try:
                        with attempt:
                            if method.upper() == "POST":
                                r = await self._curl_post(url, headers=headers, json=kwargs.get('json'))
                            else:
                                r = await self._curl_get(url, headers=headers)
                            body = r.text
                            status = r.status_code

                            # Check if curl_cffi also got a Cloudflare page
                            body_lower = body.lower()
                            if "cloudflare" in body_lower or "just a moment" in body_lower or "cf-challenge" in body_lower:
                                # Pass to Stage 3 (FlareSolverr)
                                raise RuntimeError("Cloudflare challenge detected by curl_cffi")
                            else:
                                # curl_cffi succeeded with real content
                                return {
                                    "status": status,
                                    "content": body,
                                    "content_bytes": r.content if isinstance(getattr(r, "content", None), (bytes, bytearray)) else body.encode("utf-8", "surrogateescape"),
                                    "headers": dict(r.headers),
                                }
                    except RuntimeError:
                        raise
            except Exception:
                # curl_cffi failed entirely – go to Stage 3
                pass

            # Stage 3: Escalate to FlareSolverr
            try:
                cf_clearance = await self._breaker.call_async(self.solve_cloudflare, url)
                if not cf_clearance:
                    raise StealthFetchError("FlareSolverr did not return cf_clearance cookie")

                # Stage 4: Retry with wreq + injected cookie
                new_headers = dict(headers or {})
                new_headers["Cookie"] = f"cf_clearance={cf_clearance}"
                new_headers["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"

                retrying = AsyncRetrying(stop=self._stop, wait=self._wait, reraise=True)
                async for attempt in retrying:
                    try:
                        with attempt:
                            r, text, headers_dict, body_bytes = await self._wreq_get(url, headers=new_headers)
                            status = r.status.as_int()
                            return {
                                "status": status,
                                "content": text,
                                "content_bytes": body_bytes,
                                "headers": headers_dict,
                            }
                    except RuntimeError:
                        raise
            except Exception as e:
                # If breaker trips or escalation fails, raise
                raise StealthFetchError(f"All stealth fetch attempts failed: {e}") from e

        # Should never reach here, but just in case
        raise StealthFetchError("All stealth fetch attempts failed without error capture.")
