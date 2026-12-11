import json
from typing import Optional, Dict, Any

from src.stealth_client import StealthSession

# Global stealth session instance
_stealth = StealthSession()

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)

HTML_HEADERS = {
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}


async def fetch_text(url: str, headers: dict | None = None, timeout: float = 20.0) -> str:
    h = dict(HTML_HEADERS)
    if headers:
        h.update(headers)
    result = await _stealth.fetch_with_escalation(url, headers=h)
    # result: {"status": int, "content": str, "headers": dict}
    if result["status"] != 200:
        raise RuntimeError(f"HTTP {result['status']} fetching {url}")
    return result["content"]


async def fetch_json(url: str, headers: dict | None = None, timeout: float = 20.0):
    h = {"User-Agent": UA, "Accept": "application/json"}
    if headers:
        h.update(headers)
    result = await _stealth.fetch_with_escalation(url, headers=h)
    # result: {"status": int, "content": str, "headers": dict}
    if result["status"] != 200:
        raise RuntimeError(f"HTTP {result['status']} fetching {url}")
    try:
        return json.loads(result["content"])
    except json.JSONDecodeError:
        return {}
