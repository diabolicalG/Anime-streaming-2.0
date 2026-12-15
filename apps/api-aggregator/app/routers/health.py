from fastapi import APIRouter, Depends
from typing import Optional
from ..registry import Registry
from ..routers.providers import get_registry
from ..metrics import metrics_text, content_type
from fastapi.responses import PlainTextResponse

router = APIRouter(tags=["health"])


@router.get("/api/health")
async def platform_health():
    reg = get_registry()
    providers = await reg.list_providers()
    # run health checks quickly
    from ..adapters.base import get_adapter
    import asyncio
    async def check(p):
        adapter = get_adapter(p, timeout_ms=3000)
        # inject health_path from config
        if "health_path" not in p:
            p["health_path"] = (p.get("config") or {}).get("health_path")
        res = await adapter.health_check()
        await reg.update_health(p["id"], res.get("status", "unhealthy"), latency_ms=res.get("latencyMs"))
        return p["id"], res
    await asyncio.gather(*[check(p) for p in providers], return_exceptions=True)
    providers = await reg.list_providers()
    overall = "healthy" if all(p["health"]["status"] in ("healthy", "unknown") for p in providers) else "degraded"
    return {"status": overall, "providers": providers}


@router.get("/api/metrics")
async def metrics():
    return PlainTextResponse(metrics_text(), media_type=content_type())


@router.get("/api/routes")
async def routes():
    reg = get_registry()
    providers = await reg.list_providers()
    cb = reg.circuit_breakers
    out = []
    for p in providers:
        b = cb.get(p["id"])
        out.append({"provider": p["id"], "priority": p["priority"], "enabled": p["enabled"], "circuitState": (b.state if b else p["circuitBreaker"]["state"]), "health": p["health"]["status"]})
    out.sort(key=lambda x: x["priority"])
    return {"routes": out}
