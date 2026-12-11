import json
from fastapi import HTTPException
from src.config import ANILIST_URL, iter_miruro_pipe_targets
from src.parser import encode_pipe_request, decode_pipe_response, deep_translate
from src.stealth_client import StealthSession

# Global stealth session instance
_stealth = StealthSession()


async def anilist_query(query: str, variables: dict = None):

    body = {"query": query}
    if variables:
        body["variables"] = variables

    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
        "Origin": "https://www.miruro.ru",
        "Referer": "https://www.miruro.ru/",
    }

    result = await _stealth.fetch_with_escalation(
        ANILIST_URL,
        method="POST",
        headers=headers,
        json=body,
    )
    # result: {"status": int, "content": str, "headers": dict}
    if result["status"] != 200:
        raise HTTPException(status_code=500, detail="anilist query failed")
    try:
        data = json.loads(result["content"])
        return data.get("data", {})
    except json.JSONDecodeError:
        raise HTTPException(status_code=500, detail="anilist query failed")


async def fetch_raw_episodes(anilist_id: int) -> dict:
    payload = {
        "path": "episodes",
        "method": "GET",
        "query": {"anilistId": anilist_id},
        "body": None,
        "version": "0.1.0",
    }
    encoded_req = encode_pipe_request(payload)

    last_status = None
    for pipe_target, headers in iter_miruro_pipe_targets(encoded_req):
        print(f"\n[KUHI API] executing pipe for raw episodes:", pipe_target)
        try:
            result = await _stealth.fetch_with_escalation(pipe_target, headers=headers)
            # result: {"status": int, "content": str, "headers": dict}
            last_status = result["status"]
            if result["status"] == 200:
                data = decode_pipe_response(result["content"].strip())
                deep_translate(data)
                return data
        except Exception as e:
            print(f"[KUHI API] Failed to connect to {pipe_target}: {e}")

    raise HTTPException(status_code=last_status or 502, detail="pipe request failed")
