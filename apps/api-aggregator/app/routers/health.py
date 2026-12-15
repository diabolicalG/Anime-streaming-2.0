from fastapi import APIRouter, Depends
from typing import Optional
from ..registry import Registry
from ..routers.providers import get_registry, require_auth
from ..metrics import metrics_text, content_type
from fastapi.responses import PlainTextResponse

router = APIRouter(tags=["health"])


@router.get("/api/health")
async def platform_health(role: str = Depends(require_auth)):
    reg = get_registry()
    providers = await reg.list_providers()
    from ..orchestration import run_health_sweep
    await run_health_sweep(reg)
    providers = await reg.list_providers()
    overall = "healthy" if all(p["health"]["status"] in ("healthy", "unknown") for p in providers) else "degraded"
    return {"status": overall, "providers": providers}


@router.get("/api/metrics")
async def metrics(role: str = Depends(require_auth)):
    return PlainTextResponse(metrics_text(), media_type=content_type())


@router.get("/api/routes")
async def routes(role: str = Depends(require_auth)):
    reg = get_registry()
    providers = await reg.list_providers()
    from ..orchestration import route_order
    cb = reg.circuit_breakers
    out = []
    for p in route_order(providers):
        b = cb.get(p["id"])
        out.append({"provider": p["id"], "priority": p["priority"], "enabled": p["enabled"], "circuitState": (b.state if b else p["circuitBreaker"]["state"]), "health": p["health"]["status"]})
    return {"routes": out}
