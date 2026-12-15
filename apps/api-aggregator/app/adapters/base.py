from abc import ABC, abstractmethod
from typing import Any, Dict, Optional
import httpx
import time


class BaseAdapter(ABC):
    def __init__(self, provider: dict, timeout_ms: int = 5000):
        self.provider = provider
        self.timeout_ms = timeout_ms
        self.base_url = provider.get("base_url") or provider.get("baseUrl")
        self.config = provider.get("config", {}) or {}
        # Decrypted secrets injected by the aggregation engine (never persisted in records)
        self.secrets: Dict[str, str] = provider.get("secrets", {}) or {}

    @abstractmethod
    async def fetch(self, path: str, params: Optional[Dict[str, Any]] = None, method: str = "GET", headers: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
        ...

    @abstractmethod
    def normalize(self, raw: Any) -> Any:
        ...

    async def health_check(self) -> Dict[str, Any]:
        health_path = self.provider.get("health_path")
        if health_path is None:
            health_path = self.provider.get("config", {}).get("health_path")
        if health_path is None:
            # external: attempt GET base
            health_path = ""
        start = time.monotonic()
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                url = (self.base_url or "").rstrip("/") + (health_path or "")
                if url == "":
                    url = self.base_url
                r = await client.get(url, headers=self.get_auth_headers())
                latency = (time.monotonic() - start) * 1000
                ok = r.status_code < 500
                return {"status": "healthy" if ok else "unhealthy", "latencyMs": latency, "statusCode": r.status_code}
        except Exception as e:
            latency = (time.monotonic() - start) * 1000
            return {"status": "unhealthy", "latencyMs": latency, "error": str(e)}

    def get_config(self) -> Dict[str, Any]:
        return self.config

    def get_auth_headers(self) -> Dict[str, str]:
        """Build auth headers from stored (decrypted) provider secrets.

        Supported secret keys:
        - ``authorization`` / ``bearer_token`` -> ``Authorization: Bearer <v>``
          (or verbatim if the value already starts with a scheme)
        - ``api_key`` -> header named by config ``auth_header_name`` (default ``X-API-Key``)
        - ``cookie`` -> ``Cookie: <v>``
        Values are never logged.
        """
        headers: Dict[str, str] = {}
        auth_type = (self.provider.get("auth_type") or self.provider.get("authType") or "none").lower()
        s = self.secrets
        if auth_type in ("none", ""):
            return headers
        bearer = s.get("bearer_token") or s.get("authorization")
        if bearer:
            headers["Authorization"] = bearer if bearer.lower().startswith(("bearer ", "basic ")) else f"Bearer {bearer}"
        if s.get("api_key"):
            headers[self.config.get("auth_header_name", "X-API-Key")] = s["api_key"]
        if s.get("cookie"):
            headers["Cookie"] = s["cookie"]
        if s.get("token") and "Authorization" not in headers:
            headers["Authorization"] = f"Bearer {s['token']}"
        return headers


class RestAdapter(BaseAdapter):
    async def fetch(self, path: str, params=None, method="GET", headers=None):
        url = (self.base_url or "").rstrip("/") + (path or "")
        h = {**(headers or {}), **self.get_auth_headers()}
        async with httpx.AsyncClient(timeout=self.timeout_ms / 1000.0) as client:
            r = await client.request(method, url, params=params, headers=h)
            try:
                data = r.json()
            except Exception:
                data = r.text
            return {"status": r.status_code, "data": data, "headers": dict(r.headers)}

    def normalize(self, raw):
        if isinstance(raw, dict) and "data" in raw:
            return raw["data"]
        return raw


class GraphQLAdapter(BaseAdapter):
    async def fetch(self, path: str, params=None, method="POST", headers=None):
        url = self.base_url
        query = (params or {}).get("query") or (self.config.get("default_query"))
        variables = (params or {}).get("variables", {})
        payload = {"query": query, "variables": variables}
        h = {"Content-Type": "application/json", **(headers or {}), **self.get_auth_headers()}
        async with httpx.AsyncClient(timeout=self.timeout_ms / 1000.0) as client:
            r = await client.post(url, json=payload, headers=h)
            try:
                data = r.json()
            except Exception:
                data = r.text
            return {"status": r.status_code, "data": data}

    def normalize(self, raw):
        if isinstance(raw, dict):
            if "data" in raw and "data" in raw.get("data", {}):
                return raw["data"].get("data")
            if "data" in raw:
                return raw["data"]
        return raw


class HtmlScrapeAdapter(BaseAdapter):
    async def fetch(self, path: str, params=None, method="GET", headers=None):
        url = (self.base_url or "").rstrip("/") + (path or "")
        h = {**(headers or {}), **self.get_auth_headers()}
        async with httpx.AsyncClient(timeout=self.timeout_ms / 1000.0, follow_redirects=True) as client:
            r = await client.get(url, params=params, headers=h)
            return {"status": r.status_code, "text": r.text, "headers": dict(r.headers)}

    def normalize(self, raw):
        return raw


class CookieSessionAdapter(RestAdapter):
    """Cookie-session adapter (e.g. MovieBox).

    Maintains a persistent httpx client so cookies set by upstream
    (session/sign-cookie flows) survive across requests. If the provider
    configures ``login_path``, a sign-in POST is attempted once using
    username/password secrets (``username``/``password``); failures are
    tolerated and the initial request proceeds unauthenticated.
    """

    def __init__(self, provider: dict, timeout_ms: int = 5000):
        super().__init__(provider, timeout_ms=timeout_ms)
        self._client: Optional[httpx.AsyncClient] = None
        self._signed_in = False

    async def _ensure_client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=self.timeout_ms / 1000.0, follow_redirects=True)
        return self._client

    async def aclose(self):
        if self._client is not None:
            await self._client.aclose()
            self._client = None
            self._signed_in = False

    async def _sign_in(self, client: httpx.AsyncClient):
        login_path = self.config.get("login_path")
        username = self.secrets.get("username")
        password = self.secrets.get("password")
        if not login_path or not username or not password or self._signed_in:
            return
        try:
            url = (self.base_url or "").rstrip("/") + login_path
            await client.post(url, json={"username": username, "password": password})
            self._signed_in = True
        except Exception:
            pass

    async def fetch(self, path: str, params=None, method="GET", headers=None):
        url = (self.base_url or "").rstrip("/") + (path or "")
        h = {**(headers or {}), **self.get_auth_headers()}
        client = await self._ensure_client()
        await self._sign_in(client)
        r = await client.request(method, url, params=params, headers=h)
        try:
            data = r.json()
        except Exception:
            data = r.text
        return {"status": r.status_code, "data": data, "headers": dict(r.headers)}

    def normalize(self, raw):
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
