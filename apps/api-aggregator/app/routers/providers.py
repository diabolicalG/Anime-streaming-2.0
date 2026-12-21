
from fastapi import APIRouter, Depends, Header, HTTPException

from ..auth import get_role_from_token
from ..registry import Registry
from ..schemas import (
    ProviderCreate,
    ProviderUpdate,
    SecretCreate,
    SecretResponse,
    EndpointCreate,
    EndpointUpdate,
    EndpointRecord,
)

router = APIRouter(prefix="/api/providers", tags=["providers"])

_registry: Registry = None


def set_registry(r: Registry):
    global _registry
    _registry = r


def get_registry() -> Registry:
    return _registry


def require_auth(authorization: str | None = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing token")
    token = authorization.split(" ", 1)[1]
    try:
        role = get_role_from_token(token)
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid token") from None
    return role


def require_admin(role: str = Depends(require_auth)):
    if role != "admin":
        raise HTTPException(status_code=403, detail="Admin required")
    return role


def require_operator(role: str = Depends(require_auth)):
    if role not in ("admin", "operator"):
        raise HTTPException(status_code=403, detail="Operator required")
    return role


def _actor(role: str | None, sub: str | None = None) -> str | None:
    return sub or role


@router.get("")
async def list_providers(role: str = Depends(require_auth)):
    reg = get_registry()
    providers = await reg.list_providers()
    return {"data": providers}


@router.post("")
async def create_provider(body: ProviderCreate, role: str = Depends(require_admin)):
    reg = get_registry()
    try:
        rec = await reg.create_provider(body.model_dump(by_alias=True), actor=_actor(role))
    except Exception:
        # Never reflect upstream/DB exception text (may embed URLs/credentials).
        raise HTTPException(status_code=400, detail="Provider could not be created") from None
    return rec


@router.get("/{pid}")
async def get_provider(pid: str, role: str = Depends(require_auth)):
    reg = get_registry()
    rec = await reg.get_provider(pid)
    if not rec:
        raise HTTPException(status_code=404, detail="Not found")
    return rec


_SENSITIVE_PROVIDER_FIELDS = {"baseUrl", "config", "authType"}


@router.put("/{pid}")
async def update_provider(
    pid: str,
    body: ProviderUpdate,
    role: str = Depends(require_operator),
):
    reg = get_registry()
    data = {k: v for k, v in body.model_dump(by_alias=True).items() if v is not None}
    # Sensitive configuration changes (URL, auth type, arbitrary config) are
    # restricted to admins; operators may only adjust non-sensitive fields.
    sensitive = set(data.keys()) & _SENSITIVE_PROVIDER_FIELDS
    if sensitive and role != "admin":
        raise HTTPException(
            status_code=403,
            detail=f"Admin required to modify sensitive fields: {', '.join(sorted(sensitive))}",
        )
    rec = await reg.update_provider(pid, data, actor=_actor(role))
    if not rec:
        raise HTTPException(status_code=404, detail="Not found")
    return rec


@router.delete("/{pid}")
async def delete_provider(pid: str, role: str = Depends(require_admin)):
    reg = get_registry()
    ok = await reg.delete_provider(pid, actor=_actor(role))
    if not ok:
        raise HTTPException(status_code=404, detail="Not found")
    return {"success": True}


@router.post("/{pid}/secret")
async def store_secret(pid: str, body: SecretCreate, role: str = Depends(require_admin)):
    reg = get_registry()
    await reg.store_secret(pid, body.keyName, body.value, actor=_actor(role))
    return {"success": True}


@router.get("/{pid}/secret/{key_name}", response_model=SecretResponse)
async def get_secret(pid: str, key_name: str, role: str = Depends(require_admin)):
    reg = get_registry()
    val = await reg.get_secret(pid, key_name)
    return SecretResponse(keyName=key_name, hasValue=val is not None)


@router.post("/secret/rotate")
async def rotate_secret_key(body: dict, role: str = Depends(require_admin)):
    """Rotate the Fernet secret-key used to encrypt provider secrets.

    Body: { "newSecretKey": "<strong new key>" }
    Re-encrypts all existing secrets under the new key. The old key must be
    retained for rollback until rotation is verified.
    """
    new_key = body.get("newSecretKey")
    if not new_key or len(new_key) < 32:
        raise HTTPException(status_code=400, detail="newSecretKey must be at least 32 characters")
    reg = get_registry()
    result = await reg.rotate_secret_key(new_key, actor=_actor(role))
    return {"success": True, "reencrypted": result["reencrypted"]}


# ---------------------------------------------------------------- endpoints

@router.get("/{pid}/endpoints", response_model=list[EndpointRecord])
async def list_endpoints(pid: str, role: str = Depends(require_auth)):
    reg = get_registry()
    return await reg.list_endpoints(pid)


@router.post("/{pid}/endpoints", response_model=EndpointRecord, status_code=201)
async def create_endpoint(pid: str, body: EndpointCreate, role: str = Depends(require_admin)):
    reg = get_registry()
    data = body.model_dump(by_alias=True)
    data["provider_id"] = pid
    try:
        return await reg.create_endpoint(data, actor=_actor(role))
    except Exception:
        raise HTTPException(status_code=400, detail="Endpoint could not be created") from None


@router.put("/endpoints/{endpoint_id}", response_model=EndpointRecord)
async def update_endpoint(endpoint_id: str, body: EndpointUpdate, role: str = Depends(require_admin)):
    reg = get_registry()
    data = {k: v for k, v in body.model_dump(by_alias=True).items() if v is not None}
    rec = await reg.update_endpoint(endpoint_id, data, actor=_actor(role))
    if not rec:
        raise HTTPException(status_code=404, detail="Not found")
    return rec


@router.delete("/endpoints/{endpoint_id}")
async def delete_endpoint(endpoint_id: str, role: str = Depends(require_admin)):
    reg = get_registry()
    ok = await reg.delete_endpoint(endpoint_id, actor=_actor(role))
    if not ok:
        raise HTTPException(status_code=404, detail="Not found")
    return {"success": True}
