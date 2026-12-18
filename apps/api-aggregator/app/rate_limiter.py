import json
import logging
import time

import redis.asyncio as redis_async

from .config import (
    RATE_LIMIT_CLIENT_RPM,
    RATE_LIMIT_DEFAULT_RPM,
    RATE_LIMIT_ENDPOINT_RPM,
    RATE_LIMIT_PROVIDER_RPM,
)

logger = logging.getLogger(__name__)


class RateLimiter:
    """Hierarchical rate limiter backed by Redis.

    Limits are configurable per-provider, per-endpoint, and per-client, with
    a configurable default. All counters use Redis INCR (atomic) with
    per-minute fixed windows shared across all aggregator instances, so
    limits are consistent regardless of which instance handles a request.

    Deliberate failure policy: FAIL-OPEN. If Redis is unreachable, requests
    are allowed (the platform stays available; only budget enforcement
    degrades) with a loud warning on the first failure and then once per 50.
    """

    def __init__(
        self,
        redis_url: str,
        default_rpm: int | None = None,
        provider_rpm: dict[str, int] | None = None,
        endpoint_rpm: dict[str, int] | None = None,
        client_rpm: int | None = None,
    ):
        self.redis = redis_async.from_url(redis_url, decode_responses=True)
        self.default_rpm = default_rpm if default_rpm is not None else RATE_LIMIT_DEFAULT_RPM
        self.provider_rpm = provider_rpm if provider_rpm is not None else RATE_LIMIT_PROVIDER_RPM
        self.endpoint_rpm = endpoint_rpm if endpoint_rpm is not None else RATE_LIMIT_ENDPOINT_RPM
        self.client_rpm = client_rpm if client_rpm is not None else RATE_LIMIT_CLIENT_RPM
        self._failures = 0

    def _note_failure(self, exc: Exception):
        self._failures += 1
        if self._failures == 1 or self._failures % 50 == 0:
            logger.warning(
                "Redis rate limiter unavailable (failure #%d: %s); failing open",
                self._failures,
                type(exc).__name__,
            )

    def _rpm_for(self, key: str, rpm_map: dict) -> int:
        """Resolve the RPM for a key from a map, falling back to default."""
        try:
            return int(rpm_map.get(key, self.default_rpm))
        except (TypeError, ValueError):
            return self.default_rpm

    async def _check_window(self, rkey: str, rpm: int) -> bool:
        """Atomically check a fixed-window counter. Returns True if allowed."""
        bucket = int(time.time() // 60)
        full_key = f"{rkey}:{bucket}"
        try:
            count = await self.redis.incr(full_key)
            if count == 1:
                await self.redis.expire(full_key, 65)
            return count <= rpm
        except Exception as e:
            self._note_failure(e)
            return True  # deliberate fail-open

    async def allow_provider(self, provider_id: str) -> bool:
        """Check provider-specific rate limit."""
        rpm = self._rpm_for(provider_id, self.provider_rpm)
        return await self._check_window(f"rl:provider:{provider_id}", rpm)

    async def allow_endpoint(self, provider_id: str, path: str) -> bool:
        """Check endpoint-specific rate limit (provider + path bucket)."""
        endpoint_key = f"{provider_id}:{path}"
        rpm = self._rpm_for(endpoint_key, self.endpoint_rpm)
        return await self._check_window(f"rl:endpoint:{endpoint_key}", rpm)

    async def allow_client(self, client_id: str) -> bool:
        """Check client-level rate limit."""
        return await self._check_window(f"rl:client:{client_id}", self.client_rpm)

    async def allow(self, key: str, rpm: int | None = None) -> bool:
        """Backward-compatible single-key check.

        Uses the given RPM or the default if not specified.
        """
        effective_rpm = rpm if rpm is not None else self.default_rpm
        return await self._check_window(f"rl:{key}", effective_rpm)

    async def close(self):
        await self.redis.close()
