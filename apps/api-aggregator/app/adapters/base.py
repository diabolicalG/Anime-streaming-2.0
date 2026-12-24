import asyncio
import json
import time
from abc import ABC, abstractmethod
from typing import Any

import httpx

from ..security import redact


class BaseAdapter(ABC):
    """Base provider adapter.

    All adapters return a standardized fetch result::

        {"status": int, "data": Any, "headers": dict, "error": Optional[str]}

    Transport errors (timeout, connection failure, cancelled) are classified
    and returned with ``status`` 0 and a redacted ``error`` string -- they are
    never raised, so the aggregation engine owns failure policy (circuit
    breaker, retries, allowPartial). Adapters cannot bypass the engine's
    rate-limit or circuit-breaker checks, which run before ``fetch()`` is
    called.
    """

    def __init__(self, provider: dict, timeout_ms: int = 5000):
        self.provider = provider
        self.timeout_ms = timeout_ms
        self.base_url = provider.get("base_url") or provider.get("baseUrl")
        self.config = provider.get("config", {}) or {}
        # Decrypted secrets injected by the aggregation engine (never persisted)
        self.secrets: dict[str, str] = provider.get("secrets", {}) or {}
        self._client: httpx.AsyncClient | None = None
        self._follow_redirects = bool(self.config.get("follow_redirects", False))

    async def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                timeout=self.timeout_ms / 1000.0,
                follow_redirects=self._follow_redirects,
            )
        return self._client

    async def aclose(self):
        """Close the adapter's HTTP client and release resources."""
        if self._client is not None and not self._client.is_closed:
            await self._client.aclose()
        self._client = None

    async def _request(
        self,
        method: str,
        url: str,
        params: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
        json_body: Any | None = None,
    ) -> dict[str, Any]:
        """Execute one HTTP request with standardized error classification.

        Returns ``{"status", "body", "headers", "error"}``. Never raises for
        transport errors.
        """
        client = await self._get_client()
        request_headers: dict[str, str] = {}
        request_headers.update(self.get_auth_headers())
        if headers:
            request_headers.update(headers)
        body = None
        if json_body is not None:
            body = json.dumps(json_body)
            request_headers.setdefault("Content-Type", "application/json")
        try:
            r = await client.request(method, url, params=params, headers=request_headers, content=body)
            return {
                "status": r.status_code,
                "body": r.text,
                "headers": dict(r.headers),
                "error": None,
            }
        except asyncio.CancelledError:
            raise
        except httpx.TimeoutException as e:
            return {"status": 0, "body": None, "headers": {}, "error": redact(f"timeout: {e}")}
        except httpx.NetworkError as e:
            return {"status": 0, "body": None, "headers": {}, "error": redact(str(e))}
        except Exception as e:  # malformed / unexpected transport errors
            return {"status": 0, "body": None, "headers": {}, "error": redact(str(e))}

    async def health_check(self) -> dict[str, Any]:
        """Health check using the same credentials as a normal request.

        Uses the configured ``timeout_ms`` (not a hardcoded value) and the
        adapter's auth headers, so authenticated providers are probed exactly
        as they would be served. A single request is made -- no duplication.
        """
        health_path = self.provider.get("health_path")
        if health_path is None:
            health_path = self.provider.get("config", {}).get("health_path")
        if health_path is None:
            health_path = ""
        start = time.monotonic()
        try:
            url = (self.base_url or "").rstrip("/") + (health_path or "")
            if not url:
                url = self.base_url or ""
            resp = await self._request("GET", url)
            latency = (time.monotonic() - start) * 1000
            if resp["error"] is not None:
                return {"status": "unhealthy", "latencyMs": latency, "statusCode": 0, "error": resp["error"]}
            ok = 200 <= resp["status"] < 400
            return {
                "status": "healthy" if ok else "unhealthy",
                "latencyMs": round(latency, 2),
                "statusCode": resp["status"],
                "error": None if ok else f"HTTP {resp['status']}",
            }
        except asyncio.CancelledError:
            raise
        except Exception as e:
            latency = (time.monotonic() - start) * 1000
            return {"status": "unhealthy", "latencyMs": round(latency, 2), "statusCode": 0, "error": redact(str(e))}

    def get_config(self) -> dict[str, Any]:
        return self.config

    def get_auth_headers(self) -> dict[str, str]:
        """Build auth headers from decrypted provider secrets.

        All configured secrets are injected (the operator deliberately
        configured them). Values are never logged or returned in responses.

        Supported secret keys:
        - ``bearer_token`` / ``authorization`` / ``token`` -> ``Authorization`` header
        - ``api_key`` -> header named by ``config.auth_header_name`` (default ``X-API-Key``)
        - ``cookie`` -> ``Cookie`` header
        """
        headers: dict[str, str] = {}
        s = self.secrets
        bearer = s.get("bearer_token") or s.get("authorization") or s.get("token")
        if bearer:
            scheme = "Bearer "
            if bearer.lower().startswith(("bearer ", "basic ")):
                scheme = ""
            headers["Authorization"] = scheme + bearer
        if s.get("api_key"):
            headers[self.config.get("auth_header_name", "X-API-Key")] = s["api_key"]
        if s.get("cookie"):
            headers["Cookie"] = s["cookie"]
        return headers

    @abstractmethod
    async def fetch(
        self,
        path: str,
        params: dict[str, Any] | None = None,
        method: str = "GET",
        headers: dict[str, str] | None = None,
        body: Any | None = None,
    ) -> dict[str, Any]:
        ...

    @abstractmethod
    def normalize(self, raw: Any) -> Any:
        ...


def _parse_body(body: str | None) -> Any:
    if body is None or not body.strip():
        return None
    try:
        return json.loads(body)
    except Exception:
        return body


class RestAdapter(BaseAdapter):
    async def fetch(
        self,
        path: str,
        params: dict[str, Any] | None = None,
        method: str = "GET",
        headers: dict[str, str] | None = None,
        body: Any | None = None,
    ) -> dict[str, Any]:
        url = (self.base_url or "").rstrip("/") + (path or "")
        h = {**(headers or {}), **self.get_auth_headers()}
        resp = await self._request(method, url, params=params, headers=h, json_body=body)
        if resp["error"] is not None:
            return {"status": resp["status"], "data": None, "headers": resp["headers"], "error": resp["error"]}
        return {
            "status": resp["status"],
            "data": _parse_body(resp["body"]),
            "headers": resp["headers"],
            "error": None,
        }

    def normalize(self, raw: Any) -> Any:
        if isinstance(raw, dict) and "data" in raw:
            return raw["data"]
        return raw


class GraphQLAdapter(BaseAdapter):
    async def fetch(
        self,
        path: str,
        params: dict[str, Any] | None = None,
        method: str = "POST",
        headers: dict[str, str] | None = None,
        body: Any | None = None,
    ) -> dict[str, Any]:
        url = self.base_url
        query = (params or {}).get("query") or self.config.get("default_query")
        variables = (params or {}).get("variables", {})
        payload = body if body is not None else {"query": query, "variables": variables}
        h = {"Content-Type": "application/json", **(headers or {}), **self.get_auth_headers()}
        resp = await self._request("POST", url, json_body=payload, headers=h)
        if resp["error"] is not None:
            return {"status": resp["status"], "data": None, "headers": resp["headers"], "error": resp["error"]}
        try:
            data = json.loads(resp["body"]) if resp["body"] else None
        except Exception:
            data = resp["body"]
        return {"status": resp["status"], "data": data, "headers": resp["headers"], "error": None}

    def normalize(self, raw: Any) -> Any:
        if isinstance(raw, dict):
            if "data" in raw and "data" in raw.get("data", {}):
                return raw["data"].get("data")
            if "data" in raw:
                return raw["data"]
        return raw


class HtmlScrapeAdapter(BaseAdapter):
    async def fetch(
        self,
        path: str,
        params: dict[str, Any] | None = None,
        method: str = "GET",
        headers: dict[str, str] | None = None,
        body: Any | None = None,
    ) -> dict[str, Any]:
        url = (self.base_url or "").rstrip("/") + (path or "")
        h = {**(headers or {}), **self.get_auth_headers()}
        resp = await self._request(method, url, params=params, headers=h, json_body=body)
        if resp["error"] is not None:
            return {"status": resp["status"], "data": None, "headers": resp["headers"], "error": resp["error"]}
        return {"status": resp["status"], "data": resp["body"], "headers": resp["headers"], "error": None}

    def normalize(self, raw: Any) -> Any:
        return raw


class CookieSessionAdapter(RestAdapter):
    """Cookie-session provider adapter (e.g. MovieBox).

    Maintains a single persistent HTTP client so session cookies set by the
    upstream survive across requests. Sessions are isolated per adapter
    instance (i.e. per provider). Sign-in is concurrency-safe (exactly one
    sign-in request at a time), verified by response status, and retried on
    HTTP 401 so expired sessions recover automatically.
    """

    def __init__(self, provider: dict, timeout_ms: int = 5000):
        super().__init__(provider, timeout_ms=timeout_ms)
        self._follow_redirects = True
        self._signed_in = False
        self._sign_in_attempted = False
        self._sign_in_last_attempt = 0.0
        self._sign_in_lock = asyncio.Lock()
        # Minimum seconds between sign-in retries after a failure (avoids
        # hammering the login endpoint, but allows eventual recovery).
        self._sign_in_retry_seconds = float(self.config.get("sign_in_retry_interval_seconds", 60))

    async def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                timeout=self.timeout_ms / 1000.0, follow_redirects=True
            )
        return self._client

    async def _sign_in(self, client: httpx.AsyncClient) -> bool:
        """Attempt sign-in, concurrency-safe. Returns whether authenticated."""
        if self._signed_in:
            return True
        async with self._sign_in_lock:
            if self._signed_in:
                return True
            # Back off after failed attempts; retry once the interval passes.
            if self._sign_in_attempted and (time.monotonic() - self._sign_in_last_attempt) < self._sign_in_retry_seconds:
                return False
            self._sign_in_attempted = True
            self._sign_in_last_attempt = time.monotonic()
            login_path = self.config.get("login_path")
            username = self.secrets.get("username")
            password = self.secrets.get("password")
            if not login_path or not username or not password:
                self._signed_in = False
                return False
            url = (self.base_url or "").rstrip("/") + login_path
            try:
                r = await client.post(url, json={"username": username, "password": password})
                # Verify authentication: 2xx plus a Set-Cookie means a real session.
                has_cookie = "set-cookie" in {k.lower() for k in (r.headers or {})}
                self._signed_in = r.status_code < 400 and (has_cookie or r.status_code < 300)
            except Exception:
                self._signed_in = False
            return self._signed_in

    async def fetch(
        self,
        path: str,
        params: dict[str, Any] | None = None,
        method: str = "GET",
        headers: dict[str, str] | None = None,
        body: Any | None = None,
    ) -> dict[str, Any]:
        url = (self.base_url or "").rstrip("/") + (path or "")
        client = await self._get_client()
        await self._sign_in(client)
        h = {**(headers or {}), **self.get_auth_headers()}
        resp = await self._request(method, url, params=params, headers=h, json_body=body)
        if resp["error"] is not None:
            return {"status": resp["status"], "data": None, "headers": resp["headers"], "error": resp["error"]}
        # Reauthenticate once on 401 (expired session) and retry the request.
        if resp["status"] == 401 and self._signed_in:
            self._signed_in = False
            self._sign_in_attempted = False
            self._sign_in_last_attempt = 0.0
            reauthed = await self._sign_in(client)
            if reauthed:
                h = {**(headers or {}), **self.get_auth_headers()}
                resp = await self._request(method, url, params=params, headers=h)
        if resp["error"] is not None:
            return {"status": resp["status"], "data": None, "headers": resp["headers"], "error": resp["error"]}
        return {
            "status": resp["status"],
            "data": _parse_body(resp["body"]),
            "headers": resp["headers"],
            "error": None,
        }

    def normalize(self, raw: Any) -> Any:
        if isinstance(raw, dict) and "data" in raw:
            return raw["data"]
        return raw


ADAPTER_MAP = {
    "rest": RestAdapter,
    "graphql": GraphQLAdapter,
    "html": HtmlScrapeAdapter,
    "scrape": HtmlScrapeAdapter,
    "cookie": CookieSessionAdapter,
    "cookie-session": CookieSessionAdapter,
    "pipe": RestAdapter,
    "custom-pipe": RestAdapter,
}


def get_adapter(provider: dict, timeout_ms: int = 5000):
    proto = provider.get("protocol", "rest")
    cls = ADAPTER_MAP.get(proto, RestAdapter)
    return cls(provider, timeout_ms=timeout_ms)
