from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.adapters.base import RestAdapter, get_adapter


@pytest.mark.asyncio
async def test_rest_adapter_normalize():
    prov = {"id": "p", "protocol": "rest", "base_url": "http://example.com"}
    adapter = RestAdapter(prov, timeout_ms=1000)
    raw = {"status": 200, "data": {"title": "X"}}
    assert adapter.normalize(raw) == {"title": "X"}


@pytest.mark.asyncio
async def test_get_adapter_default_rest():
    prov = {"id": "p", "protocol": "unknown", "base_url": "http://example.com"}
    adapter = get_adapter(prov)
    assert isinstance(adapter, RestAdapter)


@pytest.mark.asyncio
async def test_rest_adapter_fetch_mocked():
    prov = {"id": "p", "protocol": "rest", "base_url": "http://example.com"}
    adapter = RestAdapter(prov, timeout_ms=1000)
    mock_resp = MagicMock()
    mock_resp.status_code = 200
    mock_resp.text = '{"ok": true}'
    mock_resp.headers = {}
    with patch("httpx.AsyncClient") as mock_client:
        instance = MagicMock()
        instance.request = AsyncMock(return_value=mock_resp)
        instance.is_closed = False
        mock_client.return_value = instance
        res = await adapter.fetch("/x", params={"a": 1})
        assert res["status"] == 200
        assert res["data"] == {"ok": True}
