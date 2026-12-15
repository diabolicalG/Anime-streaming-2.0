import logging
import time
from typing import Optional
import redis.asyncio as redis_async

logger = logging.getLogger(__name__)


class RateLimiter:
    """Per-provider fixed-window rate limiter backed by Redis.

    Deliberate failure policy: FAIL-OPEN. If Redis is unreachable, requests
    are allowed (the platform stays available; only the budget enforcement
    degrades) with a loud warning on the first failure and then once per 50.
    Counters use Redis INCR (atomic), so concurrent callers cannot race the
    count; the window key is the current minute bucket shared by all
    instances.
    """

    def __init__(self, redis_url: str):
        self.redis = redis_async.from_url(redis_url, decode_responses=True)
        self._failures = 0

    def _note_failure(self, exc: Exception):
        self._failures += 1
        if self._failures == 1 or self._failures % 50 == 0:
            logger.warning(
                "Redis rate limiter unavailable (failure #%d: %s); failing open",
                self._failures,
                type(exc).__name__,
            )

    async def allow(self, key: str, rpm: int) -> bool:
        # simple fixed window per minute
        bucket = int(time.time() // 60)
        rkey = f"rl:{key}:{bucket}"
        try:
            count = await self.redis.incr(rkey)
            if count == 1:
                await self.redis.expire(rkey, 65)
            return count <= rpm
        except Exception as e:
            self._note_failure(e)
            return True  # deliberate fail-open; see class docstring

    async def close(self):
        await self.redis.close()
