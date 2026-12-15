import asyncio
import logging
from typing import List

from .adapters.base import get_adapter
from .config import HEALTH_CHECK_INTERVAL_SECONDS

logger = logging.getLogger(__name__)


async def run_health_sweep(registry, timeout_ms: int = 3000) -> List[dict]:
    """Run one health-check pass over all enabled providers.

    Updates the registry (health status, latency, circuit breaker state)
    for each provider and returns per-provider results. Providers with
    open circuits are still probed so recovery is detected (half-open).
    """
    providers = await registry.list_providers()
    results: List[dict] = []

    async def check(p: dict):
        adapter = get_adapter(p, timeout_ms=timeout_ms)
        res = await adapter.health_check()
        status = res.get("status", "unhealthy")
        await registry.update_health(p["id"], status, latency_ms=res.get("latencyMs"))
        return {"provider": p["id"], "status": status, "latencyMs": res.get("latencyMs"), "statusCode": res.get("statusCode")}

    enabled = [p for p in providers if p.get("enabled")]
    swept = await asyncio.gather(*[check(p) for p in enabled], return_exceptions=True)
    for p, r in zip(enabled, swept):
        if isinstance(r, Exception):
            results.append({"provider": p["id"], "status": "unhealthy", "error": str(r)})
        else:
            results.append(r)
    return results


async def health_loop(registry, interval_seconds: int = None):
    """Background loop: periodic health monitoring (stage 5 orchestration).

    Runs until cancelled (task cancellation on shutdown). Failures in a
    sweep are logged and never crash the loop.
    """
    interval = interval_seconds if interval_seconds is not None else HEALTH_CHECK_INTERVAL_SECONDS
    logger.info("Health monitoring loop started (interval=%ss)", interval)
    while True:
        try:
            await run_health_sweep(registry)
        except asyncio.CancelledError:
            raise
        except Exception as e:  # keep the platform alive on sweep errors
            logger.warning("Health sweep failed: %s", e)
        await asyncio.sleep(interval)


def route_order(providers: List[dict]) -> List[dict]:
    """Intelligent routing order: enabled + circuit closed first, then by priority.

    Failover is implicit: aggregation fans out concurrently and the merge
    excludes open-circuit / failing providers, falling back to the next
    healthy provider by priority.
    """
    def key(p):
        cb_open = (p.get("circuitBreaker") or {}).get("state") == "open"
        return (0 if p.get("enabled") else 2, 1 if cb_open else 0, p.get("priority", 99))

    return sorted(providers, key=key)
