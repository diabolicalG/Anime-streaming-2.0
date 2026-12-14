"""Cloudflare bypass via FlareSolverr.

Part 5 of the Miruro reliability plan: when the shared ``curl_cffi`` session
gets a Cloudflare challenge (403/429/"Just a moment..."), this module asks a
local FlareSolverr instance (``http://127.0.0.1:8191``) to solve the challenge
and return the ``cf_clearance`` cookie plus the browser user-agent string.

The returned cookie/UA are then injected into the existing shared
``curl_cffi`` session so subsequent requests to ``miruro.tv`` carry the
clearance cookie and a consistent TLS fingerprint.
"""

from __future__ import annotations

from typing import Optional

import httpx

FLARESOLVERR_URL = "http://127.0.0.1:8191/v1"
FLARESOLVERR_TIMEOUT = 300.0


class CloudflareBypassError(Exception):
    """Raised when FlareSolverr cannot obtain a Cloudflare clearance cookie."""

    def __init__(self, message: str, details: Optional[dict] = None) -> None:
        super().__init__(message)
        self.details = details or {}


async def solve_cloudflare(target_url: str) -> dict:
    """Ask FlareSolverr to solve Cloudflare for ``target_url``.

    Parameters
    ----------
    target_url:
        The URL we ultimately want to access.  Per the bypass design we hit the
        root domain ``https://www.miruro.tv`` to obtain the clearance cookie,
        not the specific API pipe endpoint.

    Returns
    -------
    dict
        ``{"cookie_str": "cf_clearance=...", "user_agent": "<ua_string>"}``

    Raises
    ------
    CloudflareBypassError
        If FlareSolverr is unreachable, returns an error, or the response does
        not contain a ``cf_clearance`` cookie / user-agent.
    """
    payload = {
        "cmd": "request.get",
        "url": "https://www.miruro.tv",
        "maxTimeout": 60000,
    }

    try:
        async with httpx.AsyncClient(timeout=FLARESOLVERR_TIMEOUT) as client:
            resp = await client.post(FLARESOLVERR_URL, json=payload)
    except Exception as exc:
        raise CloudflareBypassError(
            f"FlareSolverr request failed: {exc}",
            {"error": str(exc), "type": type(exc).__name__},
        ) from exc

    if resp.status_code != 200:
        raise CloudflareBypassError(
            f"FlareSolverr returned HTTP {resp.status_code}",
            {
                "status_code": resp.status_code,
                "body": resp.text[:500],
            },
        )

    try:
        data = resp.json()
    except Exception as exc:
        raise CloudflareBypassError(
            f"FlareSolverr returned invalid JSON: {exc}",
            {"body": resp.text[:500]},
        ) from exc

    if data.get("status") != "ok":
        raise CloudflareBypassError(
            f"FlareSolverr reported non-ok status: {data.get('status')!r}",
            {"response": data},
        )

    solution = data.get("solution") or {}
    cookies = solution.get("cookies") or []
    user_agent = solution.get("userAgent") or solution.get("user-agent")

    cf_clearance: Optional[str] = None
    for cookie in cookies:
        if isinstance(cookie, dict) and cookie.get("name") == "cf_clearance":
            cf_clearance = cookie.get("value")
            break

    if not cf_clearance:
        raise CloudflareBypassError(
            "FlareSolverr response did not contain a cf_clearance cookie",
            {"cookies": cookies, "solution": solution},
        )

    if not user_agent:
        raise CloudflareBypassError(
            "FlareSolverr response did not contain a user-agent string",
            {"solution": solution},
        )

    return {
        "cookie_str": f"cf_clearance={cf_clearance}",
        "user_agent": user_agent,
    }
