from fastapi import APIRouter, Depends, HTTPException

from ..aggregator import AggregationEngine
from ..routers.providers import require_auth
from ..schemas import AggregationRequest

router = APIRouter(tags=["aggregate"])
_engine: AggregationEngine = None


def set_engine(e: AggregationEngine):
    global _engine
    _engine = e


def get_engine() -> AggregationEngine:
    return _engine


@router.post("/api/aggregate")
async def aggregate(body: AggregationRequest, role: str = Depends(require_auth)):
    eng = get_engine()
    if eng is None:
        raise HTTPException(status_code=503, detail="Engine not ready")
    res = await eng.aggregate(body.model_dump())
    return res
