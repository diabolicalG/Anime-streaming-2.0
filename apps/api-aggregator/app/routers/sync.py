"""Read-only visibility into the anime backend's sync scheduler.

The backend retains exclusive ownership of sync scheduling/execution
(SyncScheduler/SyncWorker + SyncJob table). This router only *reads*
backend HTTP endpoints; it never writes SyncJobs and runs no competing
scheduler.

NOTE: the running backend currently does not mount its sync router
(`/api/sync/*` returns 404). In that case this endpoint reports
``available: false`` honestly instead of failing — see plan risk table
("Backend exposes sync job status via HTTP endpoint — Assumed").
"""
import os
import logging
import httpx
from fastapi import APIRouter, Depends

from .providers import get_registry, require_auth
from ..security import redact

logger = logging.getLogger(__name__)
router = APIRouter(tags=["sync"])
TIMEOUT = 5.0


async def _backend_base() -> str:
    reg = get_registry()
    if reg is not None:
        p = await reg.get_provider("anime-backend")
        if p:
            return (p.get("base_url") or p.get("baseUrl") or "").rstrip("/")
    return os.getenv("ANIME_BACKEND_URL", "http://localhost:3000").rstrip("/")


async def _proxy(path: str, params: dict = None) -> dict:
    base = await _backend_base()
    url = base + path
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT) as client:
            r = await client.get(url, params=params or {})
    except Exception as e:
        return {"available": False, "backend": base, "detail": f"backend unreachable: {redact(str(e))}"}
    if r.status_code == 404:
        return {
            "available": False,
            "backend": base,
            "detail": "backend does not expose this sync endpoint yet (router not mounted); sync remains backend-owned",
        }
    try:
        data = r.json()
    except Exception:
        data = {"raw": r.text}
    return {"available": r.status_code < 400, "backend": base, "status": r.status_code, "data": data}


@router.get("/api/sync/status")
async def sync_status(role: str = Depends(require_auth)):
    return await _proxy("/api/sync/status")


@router.get("/api/sync/jobs")
async def sync_jobs(limit: int = 20, role: str = Depends(require_auth)):
    return await _proxy("/api/sync/jobs", params={"limit": str(limit)})
