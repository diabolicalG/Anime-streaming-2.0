import asyncio
import hashlib
import json
import logging

import redis.asyncio as redis_async

from .config import CACHE_DEDUP_CONCURRENT

logger = logging.getLogger(__name__)


class Cache:
    """Redis response cache.

    Deliberate failure policy: Redis outages degrade to cache-miss (reads
    return None, writes are dropped) -- aggregation stays available without
    the cache. Failures are surfaced via a loud warning on the first failure
    and then once per 50 failures (no silent swallowing, no log spam).

    Stage 3 additions:
    - Cache keys include provider configuration identity (base_url, protocol,
      config version) so meaningful provider config changes invalidate
      cached results.
    - invalidate_provider(pid) evicts all cached entries for a provider on
      config change.
    - Dedup of concurrent identical requests: in-flight requests are tracked
      so identical concurrent calls share a single upstream fetch.
    """

    def __init__(self, redis_url: str, default_ttl: int = 60, enabled: bool = True):
        self.redis = redis_async.from_url(redis_url, decode_responses=True)
        self.default_ttl = default_ttl
        self.enabled = enabled
        self._failures = 0
        # In-flight dedup: key -> asyncio.Event set when the result is ready.
        # The value stored is the cached result dict once computed.
        self._inflight: dict[str, asyncio.Event] = {}
        self._inflight_results: dict[str, dict | None] = {}
        self._inflight_lock = asyncio.Lock()

    def _note_failure(self, exc: Exception):
        self._failures += 1
        if self._failures == 1 or self._failures % 50 == 0:
            logger.warning(
                "Redis cache unavailable (failure #%d: %s); degrading to cache-miss",
                self._failures,
                type(exc).__name__,
            )

    def key(self, provider: str, path: str, params: dict, config_identity: dict | None = None) -> str:
        """Build a cache key that includes provider configuration identity.

        Including base_url, protocol, and config version means that when a
        provider's configuration changes, the old cache entries are no longer
        looked up (they hash to a different key), preventing stale results
        from being reused.
        """
        identity = config_identity or {}
        payload = {
            "p": provider,
            "path": path,
            "params": params,
            "base_url": identity.get("base_url", ""),
            "protocol": identity.get("protocol", ""),
            "config_version": identity.get("config_version", ""),
        }
        h = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
        return f"cache:{provider}:{h}"

    async def get(self, key: str) -> dict | None:
        if not self.enabled:
            return None
        try:
            v = await self.redis.get(key)
            if v:
                return json.loads(v)
        except Exception as e:
            self._note_failure(e)
            return None
        return None

    async def set(self, key: str, value: dict, ttl: int | None = None):
        if not self.enabled:
            return
        try:
            await self.redis.set(key, json.dumps(value), ex=ttl or self.default_ttl)
        except Exception as e:
            self._note_failure(e)

    async def invalidate_provider(self, pid: str):
        """Best-effort eviction of all cached entries for a provider.

        Called when provider configuration changes so stale results are not
        served under the new configuration identity. Redis SCAN is used to
        find matching keys; failures degrade gracefully (cache simply keeps
        old entries until TTL expiry).
        """
        if not self.enabled:
            return
        try:
            cursor = 0
            pattern = f"cache:{pid}:*"
            while True:
                cursor, keys = await self.redis.scan(cursor, match=pattern, count=100)
                if keys:
                    await self.redis.delete(*keys)
                if cursor == 0:
                    break
        except Exception as e:
            self._note_failure(e)

    async def get_inflight(self, key: str) -> dict | None:
        """Check if an identical request is already in flight.

        Returns the result if the in-flight request has completed, or None
        if no such request exists or it is still pending.
        """
        if not CACHE_DEDUP_CONCURRENT:
            return None
        async with self._inflight_lock:
            event = self._inflight.get(key)
            if event is None:
                return None
            if event.is_set():
                return self._inflight_results.pop(key, None)
            return None  # still in flight

    async def register_inflight(self, key: str) -> bool:
        """Register an in-flight request for dedup.

        Returns True if this caller is the leader (should perform the fetch),
        False if another caller is already fetching (should wait).
        """
        if not CACHE_DEDUP_CONCURRENT:
            return True
        async with self._inflight_lock:
            if key in self._inflight:
                return False
            event = asyncio.Event()
            self._inflight[key] = event
            self._inflight_results[key] = None
            return True

    async def complete_inflight(self, key: str, result: dict | None):
        """Mark an in-flight request as complete and wake waiters."""
        if not CACHE_DEDUP_CONCURRENT:
            return
        async with self._inflight_lock:
            self._inflight_results[key] = result
            event = self._inflight.pop(key, None)
            if event is not None:
                event.set()

    async def wait_inflight(self, key: str) -> dict | None:
        """Wait for an in-flight request to complete and return its result."""
        async with self._inflight_lock:
            event = self._inflight.get(key)
        if event is None:
            return None
        await event.wait()
        return self._inflight_results.pop(key, None)

    async def close(self):
        await self.redis.close()
