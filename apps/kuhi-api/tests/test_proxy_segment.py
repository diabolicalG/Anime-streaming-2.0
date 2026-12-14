"""proxy_segment must pass video segments through as bytes, not decoded text.

Run with the project venv:
    apps/kuhi-api/.venv/bin/python3 -m pytest apps/kuhi-api/tests/test_proxy_segment.py
or directly:
    apps/kuhi-api/.venv/bin/python3 apps/kuhi-api/tests/test_proxy_segment.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient  # noqa: E402
import src.main as main  # noqa: E402

BIN = bytes(range(256)) * 4  # deliberately invalid UTF-8


class FakeStealth:
    async def fetch_with_escalation(self, url, headers=None, **kwargs):
        return {
            "status": 200,
            "content": BIN.decode("utf-8", errors="replace"),
            "content_bytes": BIN,
            "headers": {"content-type": "video/mp2t"},
        }


def test_proxy_segment_returns_bytes_unchanged():
    main._stealth = FakeStealth()
    client = TestClient(main.app)
    resp = client.get(
        "/proxy_segment",
        params={"url": "https://cdn.example/seg.ts", "referer": "https://example.com/"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.content == BIN, "segment bytes corrupted by text decoding"


if __name__ == "__main__":
    test_proxy_segment_returns_bytes_unchanged()
    print("test_proxy_segment_returns_bytes_unchanged PASSED")
