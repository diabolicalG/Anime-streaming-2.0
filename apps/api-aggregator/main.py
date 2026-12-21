import asyncio
import logging
import socket
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.aggregator import AggregationEngine
from app.cache import Cache
from app.config import (
    AGGREGATOR_MAX_CONCURRENT_PROVIDERS,
    AGGREGATOR_MAX_PROVIDERS,
    AGGREGATOR_PER_PROVIDER_CONCURRENCY,
    CACHE_DEFAULT_TTL_SECONDS,
    CACHE_ENABLED,
    CORS_ALLOW_ORIGINS,
    DISCOVERY_INTERVAL_SECONDS,
    HEALTH_CHECK_INTERVAL_SECONDS,
    PORT,
    RATE_LIMIT_CLIENT_RPM,
    RATE_LIMIT_DEFAULT_RPM,
    RATE_LIMIT_ENDPOINT_RPM,
    RATE_LIMIT_PROVIDER_RPM,
    REDIS_URL,
    validate_config,
)
from app.db import init_db
from app.discovery import discover
from app.logging_config import setup_logging
from app.orchestration import health_loop, discovery_loop
from app.rate_limiter import RateLimiter
from app.registry import Registry
from app.routers import aggregate, auth, health, providers, sync
from app.routers.aggregate import get_engine, set_engine
from app.routers.providers import set_registry

setup_logging()
logger = logging.getLogger(__name__)


def check_port(port: int):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        s.bind(("0.0.0.0", port))
    except OSError as e:
        raise RuntimeError(f"Port {port} is already in use: {e}") from e
    finally:
        s.close()


# Fail loudly on missing/weak configuration before anything else runs.
validate_config()

# Port conflict detection at import time (before uvicorn binds)
check_port(PORT)

registry = Registry()
_health_task = None
_discovery_task = None


async def _start_health_task_once():
    """Start the background health loop exactly once per process.

    Guards against duplicate loops if the lifespan is re-entered (e.g.
    repeated TestClient enter/exit in tests).
    """
    global _health_task
    if _health_task is not None and not _health_task.done():
        return _health_task
    _health_task = asyncio.create_task(health_loop(registry, HEALTH_CHECK_INTERVAL_SECONDS))
    return _health_task


async def _stop_health_task():
    global _health_task
    if _health_task is None:
        return
    _health_task.cancel()
    try:
        await asyncio.wait_for(asyncio.shield(_health_task), timeout=5)
    except (TimeoutError, asyncio.CancelledError):
        pass
    _health_task = None


async def _start_discovery_task_once():
    """Start the background discovery loop exactly once per process."""
    global _discovery_task
    if _discovery_task is not None and not _discovery_task.done():
        return _discovery_task
    stop_event = asyncio.Event()
    _discovery_task = asyncio.create_task(
        discovery_loop(registry, DISCOVERY_INTERVAL_SECONDS, stop_event=stop_event)
    )
    return _discovery_task, stop_event


async def _stop_discovery_task():
    global _discovery_task
    if _discovery_task is None:
        return
    _discovery_task.cancel()
    try:
        await asyncio.wait_for(asyncio.shield(_discovery_task), timeout=5)
    except (TimeoutError, asyncio.CancelledError):
        pass
    _discovery_task = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    await discover(registry)
    set_registry(registry)
    cache = Cache(REDIS_URL, default_ttl=CACHE_DEFAULT_TTL_SECONDS, enabled=CACHE_ENABLED)
    rl = RateLimiter(
        REDIS_URL,
        default_rpm=RATE_LIMIT_DEFAULT_RPM,
        provider_rpm=RATE_LIMIT_PROVIDER_RPM,
        endpoint_rpm=RATE_LIMIT_ENDPOINT_RPM,
        client_rpm=RATE_LIMIT_CLIENT_RPM,
    )
    # Startup dependency probe: Redis is deliberately non-fatal (cache /
    # rate-limit degrade), but surface it loudly with remediation.
    try:
        await cache.redis.ping()
        logger.info("Redis reachable (%s)", REDIS_URL.rsplit('@', 1)[-1])
    except Exception as e:
        logger.error(
            "Redis unreachable (%s): cache, rate-limit and login-throttle will "
            "degrade (fail-open / in-memory). Check REDIS_URL. Error: %s",
            REDIS_URL.rsplit('@', 1)[-1], type(e).__name__,
        )
    engine = AggregationEngine(
        registry,
        cache=cache,
        rate_limiter=rl,
        max_providers=AGGREGATOR_MAX_PROVIDERS,
        max_concurrent_providers=AGGREGATOR_MAX_CONCURRENT_PROVIDERS,
        per_provider_concurrency=AGGREGATOR_PER_PROVIDER_CONCURRENCY,
    )
    # When provider config changes in the registry, evict stale adapters +
    # cache so the engine never serves results under the old identity.
    registry.on_config_change = engine.invalidate_provider
    set_engine(engine)
    await _start_health_task_once()
    await _start_discovery_task_once()
    logger.info("Platform started on port %s", PORT)
    yield
    await _stop_health_task()
    await _stop_discovery_task()
    eng = get_engine()
    if eng is not None:
        await eng.close_adapters()
    await cache.close()
    await rl.close()


app = FastAPI(title="Universal API Aggregation & Management Platform", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ALLOW_ORIGINS,
    allow_credentials=bool(CORS_ALLOW_ORIGINS) and "*" not in CORS_ALLOW_ORIGINS,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)

app.include_router(auth.router)
app.include_router(providers.router)
app.include_router(health.router)
app.include_router(aggregate.router)
app.include_router(sync.router)


@app.get("/")
async def root():
    return {"service": "api-aggregator", "port": PORT, "status": "ok"}
