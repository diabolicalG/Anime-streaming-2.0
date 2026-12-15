import json
import hashlib
import logging
import redis.asyncio as redis_async
from typing import Optional

logger = logging.getLogger(__name__)


class Cache:
    """Redis response cache.

    Deliberate failure policy: Redis outages degrade to cache-miss (reads
    return None, writes are dropped) -- aggregation stays available without
    the cache. Failures are surfaced via a loud warning on the first failure
    and then once per 50 failures (no silent swallowing, no log spam).
    """

    def __init__(self, redis_url: str, default_ttl: int = 60):
        self.redis = redis_async.from_url(redis_url, decode_responses=True)
        self.default_ttl = default_ttl
        self._failures = 0

    def _note_failure(self, exc: Exception):
        self._failures += 1
        if self._failures == 1 or self._failures % 50 == 0:
            logger.warning(
                "Redis cache unavailable (failure #%d: %s); degrading to cache-miss",
                self._failures,
                type(exc).__name__,
            )

    def key(self, provider: str, path: str, params: dict) -> str:
        h = hashlib.sha256(json.dumps({"p": provider, "path": path, "params": params}, sort_keys=True).encode()).hexdigest()
        return f"cache:{provider}:{h}"

    async def get(self, key: str) -> Optional[dict]:
        try:
            v = await self.redis.get(key)
            if v:
                return json.loads(v)
        except Exception as e:
            self._note_failure(e)
            return None
        return None

    async def set(self, key: str, value: dict, ttl: Optional[int] = None):
        try:
            await self.redis.set(key, json.dumps(value), ex=ttl or self.default_ttl)
        except Exception as e:
            self._note_failure(e)

    async def close(self):
        await self.redis.close()
