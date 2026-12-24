import asyncio
import logging

from .adapters.base import get_adapter
from .config import HEALTH_CHECK_INTERVAL_SECONDS, DISCOVERY_INTERVAL_SECONDS

logger = logging.getLogger(__name__)

# Shared lock prevents overlapping health sweeps from corrupting provider
# state or creating duplicate adapter instances.
_health_sweep_lock = asyncio.Lock()


def classify_health(status_code: int | None) -> str:
    """Classify an HTTP response into healthy/unhealthy.

    Authentication failures (401), forbidden responses (403), and missing
    resources (404) are NOT automatically treated as proof of provider
    health — they indicate the provider is reachable but the specific
    request/path is not authorized or not found. Only 2xx-3xx responses
    count as healthy.
    """
    if status_code is None:
        return "unhealthy"
    if 200 <= status_code < 400:
        return "healthy"
    return "unhealthy"


async def run_health_sweep(registry, timeout_ms: int = 3000) -> list[dict]:
    """Run one health-check pass over all enabled providers.

    - Closes every adapter/HTTP client created during the sweep (no leaks).
    - Correctly classifies responses: 401/403/404 are unhealthy, not healthy.
    - Prevents overlapping sweeps via a shared lock.
    - Updates registry (health status, latency, circuit breaker state).
    """
    async with _health_sweep_lock:
        providers = await registry.list_providers()
        results: list[dict] = []

        async def check(p: dict):
            adapter = None
            try:
                adapter = get_adapter(p, timeout_ms=timeout_ms)
                res = await adapter.health_check()
                status_code = res.get("statusCode") or res.get("status", 0)
                status = classify_health(status_code)
                latency = res.get("latencyMs")
                cb = registry.circuit_breakers.get(p["id"])
                if status == "healthy":
                    if cb is not None:
                        cb.record_success(is_health_check=True)
                else:
                    if cb is not None:
                        cb.record_failure(status=status_code)
                await registry.update_health(p["id"], status, latency_ms=latency)
                return {
                    "provider": p["id"],
                    "status": status,
                    "latencyMs": latency,
                    "statusCode": status_code,
                }
            except Exception as e:
                # Sweep exceptions mark the provider unhealthy but never crash.
                await registry.update_health(p["id"], "unhealthy", latency_ms=None, error=str(e))
                return {"provider": p["id"], "status": "unhealthy", "error": str(e)}
            finally:
                if adapter is not None:
                    try:
                        await adapter.aclose()
                    except Exception:
                        pass

        enabled = [p for p in providers if p.get("enabled")]
        swept = await asyncio.gather(*[check(p) for p in enabled], return_exceptions=True)
        for p, r in zip(enabled, swept, strict=True):
            if isinstance(r, Exception):
                results.append({"provider": p["id"], "status": "unhealthy", "error": str(r)})
            else:
                results.append(r)
        return results


async def health_loop(registry, interval_seconds: int = None):
    """Background loop: periodic health monitoring.

    Runs until cancelled (task cancellation on shutdown). Failures in a
    sweep are logged and never crash the loop. Uses the configured
    HEALTH_CHECK_INTERVAL_SECONDS.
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


async def discovery_loop(registry, interval_seconds: int = None, stop_event: asyncio.Event | None = None):
    """Background loop: periodic provider discovery.

    Uses the configured DISCOVERY_INTERVAL_SECONDS. Runs until cancelled or
    stop_event is set.
    """
    from .discovery import discover

    interval = interval_seconds if interval_seconds is not None else DISCOVERY_INTERVAL_SECONDS
    logger.info("Discovery loop started (interval=%ss)", interval)
    while True:
        try:
            await discover(registry)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.warning("Discovery sweep failed: %s", e)
        if stop_event is not None and stop_event.is_set():
            break
        await asyncio.sleep(interval)


def route_order(providers: list[dict]) -> list[dict]:
    """Intelligent routing order: enabled + circuit closed first, then by priority.

    Failover is implicit: aggregation fans out concurrently and the merge
    excludes open-circuit / failing providers, falling back to the next
    healthy provider by priority.
    """

    def key(p):
        cb_open = (p.get("circuitBreaker") or {}).get("state") == "open"
        return (0 if p.get("enabled") else 2, 1 if cb_open else 0, p.get("priority", 99))

    return sorted(providers, key=key)
