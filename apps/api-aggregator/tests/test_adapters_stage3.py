"""Stage 3: adapter reliability tests.

Covers: authenticated health checks, credential injection/decryption, cookie
persistence across requests, session isolation, auth expiration/reauth,
concurrent session use, client cleanup, provider/malformed errors, and
adapter compatibility with the aggregation engine.
"""
import asyncio
import json
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from app.adapters.base import (
    CookieSessionAdapter,
    GraphQLAdapter,
    HtmlScrapeAdapter,
    RestAdapter,
)
from app.aggregator import AggregationEngine
from app.security import redact


class FakeRegistry:
    def __init__(self, providers, secrets=None):
        if isinstance(providers, dict):
            self._providers = providers
        else:
            self._providers = {p["id"]: p for p in providers}
        self.circuit_breakers: dict = {}
        self._secrets = secrets or {}

    async def list_providers(self):
        return list(self._providers.values())

    async def get_provider(self, pid):
        return self._providers.get(pid)

    async def update_health(self, pid, status, latency_ms=None, error=None):
        pass

    async def get_secrets(self, pid):
        return self._secrets.get(pid, {})


def prov(pid, priority=5, base_url="http://x", protocol="rest", health_path="/", enabled=True, auth_type="none"):
    return {
        "id": pid,
        "name": pid,
        "protocol": protocol,
        "base_url": base_url,
        "baseUrl": base_url,
        "auth_type": auth_type,
        "authType": auth_type,
        "capabilities": [],
        "priority": priority,
        "enabled": enabled,
        "config": {"health_path": health_path},
    }


# ---------------------------------------------------------------- mocked client helper

class _MockResp:
    def __init__(self, status_code=200, json_data=None, text=None, headers=None):
        self.status_code = status_code
        self._json = json_data
        if text is not None:
            self.text = text
        elif json_data is not None:
            self.text = json.dumps(json_data)
        else:
            self.text = ""
        self.headers = headers or {}

    def json(self):
        if self._json is None:
            raise ValueError("no json")
        return self._json


def _mock_client(capture_headers=None, resp=None):
    """Patch httpx.AsyncClient; capture request headers via capture_headers list."""
    client_mock = MagicMock()
    instance = MagicMock()

    async def _request(method, url, params=None, headers=None, content=None, **kwargs):
        if capture_headers is not None:
            capture_headers.append(dict(headers or {}))
        r = resp or _MockResp()
        return r

    instance.request = _request
    client_mock.return_value = instance
    client_mock.return_value.__aenter__ = AsyncMock(return_value=instance)
    client_mock.return_value.__aexit__ = AsyncMock(return_value=False)
    client_mock.return_value.is_closed = False
    return patch("httpx.AsyncClient", client_mock)


# ---------------------------------------------------------------- authenticated health checks

@pytest.mark.asyncio
async def test_health_check_injects_bearer_token():
    provider = prov("p", auth_type="bearer", health_path="/healthz")
    provider["secrets"] = {"bearer_token": "tok-123"}
    captured = []
    resp = _MockResp(status_code=200)
    with _mock_client(capture_headers=captured, resp=resp):
        adapter = RestAdapter(provider)
        res = await adapter.health_check()
    assert res["status"] == "healthy"
    assert captured
    assert captured[0].get("Authorization") == "Bearer tok-123"


@pytest.mark.asyncio
async def test_health_check_injects_api_key():
    provider = prov("p", auth_type="none", health_path="/healthz")
    provider["secrets"] = {"api_key": "k1"}
    provider["config"]["auth_header_name"] = "X-API-Key"
    captured = []
    with _mock_client(capture_headers=captured, resp=_MockResp(status_code=200)):
        adapter = RestAdapter(provider)
        await adapter.health_check()
    assert captured[0].get("X-API-Key") == "k1"


@pytest.mark.asyncio
async def test_health_check_injects_secrets_regardless_of_auth_type():
    provider = prov("p", auth_type="none", health_path="/healthz")
    provider["secrets"] = {"api_key": "k1"}
    provider["config"]["auth_header_name"] = "X-API-Key"
    captured = []
    with _mock_client(capture_headers=captured, resp=_MockResp(status_code=200)):
        adapter = RestAdapter(provider)
        await adapter.health_check()
    assert captured[0].get("X-API-Key") == "k1"


@pytest.mark.asyncio
async def test_health_check_uses_configured_timeout_not_hardcoded_five_seconds():
    provider = prov("p", health_path="/healthz")
    with patch("httpx.AsyncClient") as mock_client:
        instance = MagicMock()

        async def _request(method, url, params=None, headers=None):
            return _MockResp(status_code=200)

        instance.request = _request
        mock_client.return_value = instance
        mock_client.return_value.is_closed = False
        adapter = RestAdapter(provider, timeout_ms=1500)
        await adapter.health_check()
        # client constructed with the adapter's timeout (1.5s), not 5.0
        call_kwargs = mock_client.call_args.kwargs
        assert call_kwargs["timeout"] == 1.5


# ---------------------------------------------------------------- credential injection / decryption

@pytest.mark.asyncio
async def test_bearer_token_credential_injection():
    provider = prov("p", auth_type="bearer")
    provider["secrets"] = {"bearer_token": "secret-bearer"}
    captured = []
    with _mock_client(capture_headers=captured, resp=_MockResp(status_code=200)):
        adapter = RestAdapter(provider)
        await adapter.fetch("/x")
    assert captured[0]["Authorization"] == "Bearer secret-bearer"


@pytest.mark.asyncio
async def test_plain_token_gets_bearer_scheme():
    provider = prov("p", auth_type="none")
    provider["secrets"] = {"token": "raw-token"}
    captured = []
    with _mock_client(capture_headers=captured, resp=_MockResp(status_code=200)):
        adapter = RestAdapter(provider)
        await adapter.fetch("/x")
    assert captured[0]["Authorization"] == "Bearer raw-token"


@pytest.mark.asyncio
async def test_cookie_secret_injection():
    provider = prov("p", auth_type="none")
    provider["secrets"] = {"cookie": "sessionid=xyz"}
    captured = []
    with _mock_client(capture_headers=captured, resp=_MockResp(status_code=200)):
        adapter = RestAdapter(provider)
        await adapter.fetch("/x")
    assert captured[0]["Cookie"] == "sessionid=xyz"


# ---------------------------------------------------------------- cookie persistence

@pytest.mark.asyncio
async def test_cookie_persists_across_separate_requests():
    login_calls = []
    api_calls = []

    async def handler(request: httpx.Request):
        path = request.url.path
        if path == "/login":
            login_calls.append(request)
            return httpx.Response(200, headers={"set-cookie": "session=abc123"})
        if path == "/api":
            api_calls.append(request.headers.get("cookie"))
            if request.headers.get("cookie") == "session=abc123":
                return httpx.Response(200, json={"ok": True})
            return httpx.Response(401)
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    real_client = httpx.AsyncClient(transport=transport)

    provider = prov("p", auth_type="none", base_url="http://example.com")
    provider["config"]["login_path"] = "/login"
    provider["secrets"] = {"username": "u", "password": "pw"}
    adapter = CookieSessionAdapter(provider)
    adapter._client = real_client

    try:
        r1 = await adapter.fetch("/api")
        r2 = await adapter.fetch("/api")
        assert r1["status"] == 200  # sign-in then cookie on first request
        assert r2["status"] == 200  # cookie persisted
        assert api_calls[1] == "session=abc123"
    finally:
        await adapter.aclose()
        await real_client.aclose()


@pytest.mark.asyncio
async def test_session_isolation_between_providers():
    calls_a = []
    calls_b = []

    async def handler_a(request):
        calls_a.append(request.headers.get("cookie"))
        return httpx.Response(200, json={"provider": "a"})

    async def handler_b(request):
        calls_b.append(request.headers.get("cookie"))
        return httpx.Response(200, json={"provider": "b"})

    ta = httpx.MockTransport(handler_a)
    tb = httpx.MockTransport(handler_b)
    ca = httpx.AsyncClient(transport=ta)
    cb = httpx.AsyncClient(transport=tb)

    pa = prov("a", base_url="http://a.example")
    pb = prov("b", base_url="http://b.example")
    pa["config"]["login_path"] = "/login"
    pb["config"]["login_path"] = "/login"
    pa["secrets"] = {"username": "ua", "password": "pa"}
    pb["secrets"] = {"username": "ub", "password": "pb"}

    ada = CookieSessionAdapter(pa)
    adb = CookieSessionAdapter(pb)
    ada._client = ca
    adb._client = cb

    try:
        ra = await ada.fetch("/api")
        rb = await adb.fetch("/api")
        assert ra["data"]["provider"] == "a"
        assert rb["data"]["provider"] == "b"
        # each provider used its own client; no cross-contamination
        assert ada._client is ca
        assert adb._client is cb
    finally:
        await ada.aclose()
        await adb.aclose()
        await ca.aclose()
        await cb.aclose()


# ---------------------------------------------------------------- auth expiration / recovery

@pytest.mark.asyncio
async def test_401_triggers_reauth_and_retry():
    attempts = []

    async def handler(request: httpx.Request):
        attempts.append(request)
        if len(attempts) == 1:
            return httpx.Response(401)
        return httpx.Response(200, headers={"set-cookie": "sess=good"}, json={"ok": True})

    transport = httpx.MockTransport(handler)
    client = httpx.AsyncClient(transport=transport)

    provider = prov("p", base_url="http://example.com")
    provider["config"]["login_path"] = "/login"
    provider["secrets"] = {"username": "u", "password": "pw"}
    adapter = CookieSessionAdapter(provider)
    adapter._client = client

    try:
        res = await adapter.fetch("/api")
        assert res["status"] == 200
        assert res["data"]["ok"] is True
        assert len(attempts) == 2  # initial 401 + reauth retry
    finally:
        await adapter.aclose()
        await client.aclose()


# ---------------------------------------------------------------- concurrent session use

@pytest.mark.asyncio
async def test_concurrent_requests_sign_in_once():
    login_count = 0

    async def handler(request: httpx.Request):
        nonlocal login_count
        if request.url.path == "/login":
            login_count += 1
            return httpx.Response(200, headers={"set-cookie": "s=x"})
        return httpx.Response(200, json={"ok": True})

    transport = httpx.MockTransport(handler)
    client = httpx.AsyncClient(transport=transport)

    provider = prov("p", base_url="http://example.com")
    provider["config"]["login_path"] = "/login"
    provider["secrets"] = {"username": "u", "password": "pw"}
    adapter = CookieSessionAdapter(provider)
    adapter._client = client

    try:
        results = await asyncio.gather(*[adapter.fetch("/api") for _ in range(8)])
        assert login_count == 1, f"expected exactly one sign-in, got {login_count}"
        assert all(r["status"] == 200 for r in results)
    finally:
        await adapter.aclose()
        await client.aclose()


# ---------------------------------------------------------------- client cleanup

@pytest.mark.asyncio
async def test_aclose_closes_client():
    provider = prov("p")
    adapter = RestAdapter(provider)
    await adapter._get_client()
    assert adapter._client is not None
    await adapter.aclose()
    assert adapter._client is None or adapter._client.is_closed


@pytest.mark.asyncio
async def test_aclose_idempotent():
    provider = prov("p")
    adapter = CookieSessionAdapter(provider)
    await adapter.aclose()
    await adapter.aclose()  # should not raise


# ---------------------------------------------------------------- provider / malformed errors

@pytest.mark.asyncio
async def test_http_404_returned_not_raised():
    provider = prov("p")
    with _mock_client(resp=_MockResp(status_code=404, text="not found")):
        adapter = RestAdapter(provider)
        res = await adapter.fetch("/missing")
    assert res["status"] == 404
    assert res["error"] is None
    assert res["data"] == "not found"


@pytest.mark.asyncio
async def test_http_500_returned_not_raised():
    provider = prov("p")
    with _mock_client(resp=_MockResp(status_code=500, json_data={"err": "boom"})):
        adapter = RestAdapter(provider)
        res = await adapter.fetch("/x")
    assert res["status"] == 500
    assert res["data"] == {"err": "boom"}


@pytest.mark.asyncio
async def test_timeout_classified_as_error_status_zero():
    provider = prov("p")
    with patch("httpx.AsyncClient") as mock_client:
        instance = MagicMock()

        async def _blow(method, url, params=None, headers=None, content=None):
            raise httpx.ConnectTimeout("connect timed out")

        instance.request = _blow
        mock_client.return_value = instance
        mock_client.return_value.is_closed = False
        adapter = RestAdapter(provider)
        res = await adapter.fetch("/x")
    assert res["status"] == 0
    assert res["error"] is not None
    assert "timed out" in res["error"]


@pytest.mark.asyncio
async def test_connection_failure_redacted():
    provider = prov("p")
    with patch("httpx.AsyncClient") as mock_client:
        instance = MagicMock()

        async def _blow(method, url, params=None, headers=None, content=None):
            raise httpx.ConnectError("failed to connect to http://user:secret@internal.leak:443")

        instance.request = _blow
        mock_client.return_value = instance
        mock_client.return_value.is_closed = False
        adapter = RestAdapter(provider)
        res = await adapter.fetch("/x")
    assert res["status"] == 0
    assert "secret" not in res["error"]
    assert "***@" in res["error"]


@pytest.mark.asyncio
async def test_malformed_json_returned_as_text():
    provider = prov("p")
    with _mock_client(resp=_MockResp(status_code=200, text="{not json")):
        adapter = RestAdapter(provider)
        res = await adapter.fetch("/x")
    assert res["status"] == 200
    assert res["data"] == "{not json"


# ---------------------------------------------------------------- graphql / html adapters

@pytest.mark.asyncio
async def test_graphql_adapter_standardized_shape():
    provider = prov("p", protocol="graphql", base_url="http://g.example/graphql")
    with _mock_client(resp=_MockResp(status_code=200, json_data={"data": {"Media": {"title": {"romaji": "X"}}}})):
        adapter = GraphQLAdapter(provider)
        res = await adapter.fetch("/", params={"query": "{ Media { title { romaji } } }"})
    assert res["status"] == 200
    assert res["data"]["data"]["Media"]["title"]["romaji"] == "X"
    assert res["error"] is None


@pytest.mark.asyncio
async def test_html_scrape_adapter_returns_text():
    provider = prov("p", protocol="html")
    with _mock_client(resp=_MockResp(status_code=200, text="<html>body</html>")):
        adapter = HtmlScrapeAdapter(provider)
        res = await adapter.fetch("/page")
    assert res["status"] == 200
    assert res["data"] == "<html>body</html>"


# ---------------------------------------------------------------- adapter compatibility with engine

@pytest.mark.asyncio
async def test_engine_classifies_adapter_errors_and_redacts():
    class BoomAdapter(RestAdapter):
        async def fetch(self, path=None, params=None, method="GET", headers=None, body=None):
            raise httpx.ConnectError("failed to connect to http://user:secret@internal.leak:443")

    def fake_get_adapter(provider, timeout_ms=5000):
        return BoomAdapter(provider)

    eng = AggregationEngine(FakeRegistry({"a": prov("a")}))
    with patch("app.aggregator.get_adapter", fake_get_adapter):
        res = await eng.aggregate({"providerIds": ["a"], "path": "/x"})
    assert res["degraded"] is True
    assert res["errors"][0]["provider"] == "a"
    assert "secret" not in res["errors"][0]["error"]
    assert "***@" in res["errors"][0]["error"]
    assert res["data"] == {"_sources": {}}


@pytest.mark.asyncio
async def test_engine_with_successful_adapter_returns_data():
    from app.aggregator import ProviderResult

    class OkAdapter(RestAdapter):
        async def fetch(self, path=None, params=None, method="GET", headers=None, body=None):
            return {"status": 200, "data": {"v": 1}, "headers": {}, "error": None}

        def normalize(self, raw):
            return raw

    async def _ok(record, path, params, method, headers, body, timeout_ms):
        adapter = OkAdapter(record)
        resp = await adapter.fetch("/x")
        return ProviderResult(record["id"], resp["status"], resp["data"], None, 0.0)

    eng = AggregationEngine(FakeRegistry({"a": prov("a")}))
    eng._call_provider = _ok
    res = await eng.aggregate({"providerIds": ["a"], "strategy": "priority"})
    assert res["degraded"] is False
    assert res["data"]["v"] == 1


def test_redact_strips_credentials():
    assert "hunter2" not in redact("postgresql://u:hunter2@localhost/db")
    assert "***@" in redact("postgresql://u:hunter2@localhost/db")
