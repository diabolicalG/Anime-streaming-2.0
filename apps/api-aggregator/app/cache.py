import json
import hashlib
import redis.asyncio as redis_async
from typing import Optional


class Cache:
    def __init__(self, redis_url: str, default_ttl: int = 60):
        self.redis = redis_async.from_url(redis_url, decode_responses=True)
        self.default_ttl = default_ttl

    def key(self, provider: str, path: str, params: dict) -> str:
        h = hashlib.sha256(json.dumps({"p": provider, "path": path, "params": params}, sort_keys=True).encode()).hexdigest()
        return f"cache:{provider}:{h}"

    async def get(self, key: str) -> Optional[dict]:
        try:
            v = await self.redis.get(key)
            if v:
                return json.loads(v)
        except Exception:
            return None
        return None

    async def set(self, key: str, value: dict, ttl: Optional[int] = None):
        try:
            await self.redis.set(key, json.dumps(value), ex=ttl or self.default_ttl)
        except Exception:
            pass

    async def close(self):
        await self.redis.close()
