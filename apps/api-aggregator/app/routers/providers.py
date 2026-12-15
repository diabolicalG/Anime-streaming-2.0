from fastapi import APIRouter, Depends, HTTPException, Header
from typing import Optional
from ..schemas import ProviderCreate, ProviderUpdate, SecretCreate, ProviderRecord
from ..registry import Registry
from ..auth import get_role_from_token, get_subject_from_token

router = APIRouter(prefix="/api/providers", tags=["providers"])

_registry: Registry = None


def set_registry(r: Registry):
    global _registry
    _registry = r


def get_registry() -> Registry:
    return _registry


def require_auth(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing token")
    token = authorization.split(" ", 1)[1]
    try:
        role = get_role_from_token(token)
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid token")
    return role


def require_admin(role: str = Depends(require_auth)):
    if role != "admin":
        raise HTTPException(status_code=403, detail="Admin required")
    return role


def require_operator(role: str = Depends(require_auth)):
    if role not in ("admin", "operator"):
        raise HTTPException(status_code=403, detail="Operator required")
    return role


@router.get("")
async def list_providers(role: str = Depends(require_auth)):
    reg = get_registry()
    providers = await reg.list_providers()
    return {"data": providers}


@router.post("")
async def create_provider(body: ProviderCreate, role: str = Depends(require_admin)):
    reg = get_registry()
    try:
        rec = await reg.create_provider(body.model_dump(by_alias=True))
    except Exception as e:
        # Never reflect upstream/DB exception text (may embed URLs/credentials).
        raise HTTPException(status_code=400, detail="Provider could not be created")
    return rec


@router.get("/{pid}")
async def get_provider(pid: str, role: str = Depends(require_auth)):
    reg = get_registry()
    rec = await reg.get_provider(pid)
    if not rec:
        raise HTTPException(status_code=404, detail="Not found")
    return rec


@router.put("/{pid}")
async def update_provider(pid: str, body: ProviderUpdate, role: str = Depends(require_operator)):
    reg = get_registry()
    data = {k: v for k, v in body.model_dump(by_alias=True).items() if v is not None}
    # map camelCase to expected keys handled by registry (expects baseUrl etc.) already camelCase
    rec = await reg.update_provider(pid, data)
    if not rec:
        raise HTTPException(status_code=404, detail="Not found")
    return rec


@router.delete("/{pid}")
async def delete_provider(pid: str, role: str = Depends(require_admin)):
    reg = get_registry()
    ok = await reg.delete_provider(pid)
    if not ok:
        raise HTTPException(status_code=404, detail="Not found")
    return {"success": True}


@router.post("/{pid}/secret")
async def store_secret(pid: str, body: SecretCreate, role: str = Depends(require_admin)):
    reg = get_registry()
    await reg.store_secret(pid, body.keyName, body.value)
    return {"success": True}


@router.get("/{pid}/secret/{key_name}")
async def get_secret(pid: str, key_name: str, role: str = Depends(require_admin)):
    reg = get_registry()
    val = await reg.get_secret(pid, key_name)
    # never return plaintext? plan says never returned. But management may need? We'll mask.
    return {"keyName": key_name, "hasValue": val is not None}
