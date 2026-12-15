import time
from typing import Optional
import redis.asyncio as redis_async


class RateLimiter:
    def __init__(self, redis_url: str):
        self.redis = redis_async.from_url(redis_url, decode_responses=True)

    async def allow(self, key: str, rpm: int) -> bool:
        # simple fixed window per minute
        bucket = int(time.time() // 60)
        rkey = f"rl:{key}:{bucket}"
        try:
            count = await self.redis.incr(rkey)
            if count == 1:
                await self.redis.expire(rkey, 65)
            return count <= rpm
        except Exception:
            return True

    async def close(self):
        await self.redis.close()
