import socket
import asyncio
import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import PORT, REDIS_URL, CACHE_DEFAULT_TTL_SECONDS, HEALTH_CHECK_INTERVAL_SECONDS, CORS_ALLOW_ORIGINS, validate_config
from app.logging_config import setup_logging
from app.db import init_db
from app.registry import Registry
from app.discovery import discover
from app.cache import Cache
from app.rate_limiter import RateLimiter
from app.aggregator import AggregationEngine
from app.orchestration import health_loop
from app.routers import providers, health, aggregate, auth, sync
from app.routers.providers import set_registry
from app.routers.aggregate import set_engine

setup_logging()
logger = logging.getLogger(__name__)


def check_port(port: int):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        s.bind(("0.0.0.0", port))
    except OSError as e:
        raise RuntimeError(f"Port {port} is already in use: {e}")
    finally:
        s.close()


# Fail loudly on missing/weak configuration before anything else runs.
validate_config()

# Port conflict detection at import time (before uvicorn binds)
check_port(PORT)

registry = Registry()


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    await discover(registry)
    set_registry(registry)
    cache = Cache(REDIS_URL, default_ttl=CACHE_DEFAULT_TTL_SECONDS)
    rl = RateLimiter(REDIS_URL)
    engine = AggregationEngine(registry, cache=cache, rate_limiter=rl)
    set_engine(engine)
    # periodic provider health monitoring (orchestration); never blocks startup
    health_task = asyncio.create_task(health_loop(registry, HEALTH_CHECK_INTERVAL_SECONDS))
    logger.info("Platform started on port %s", PORT)
    yield
    health_task.cancel()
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
