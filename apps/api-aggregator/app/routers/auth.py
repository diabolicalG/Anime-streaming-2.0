from fastapi import APIRouter, HTTPException
from ..schemas import LoginRequest, TokenResponse
from ..auth import authenticate, issue_tokens, decode_token, _USERS
from ..security import create_access_token

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login")
async def login(body: LoginRequest):
    u = authenticate(body.username, body.password)
    if not u:
        raise HTTPException(status_code=401, detail="Invalid credentials")
    access, refresh = issue_tokens(body.username)
    return {"accessToken": access, "refreshToken": refresh, "tokenType": "bearer"}


@router.post("/refresh")
async def refresh(refreshToken: str):
    try:
        payload = decode_token(refreshToken)
        if payload.get("type") != "refresh":
            raise ValueError("not refresh")
        username = payload.get("sub")
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid refresh token")
    if username not in _USERS:
        raise HTTPException(status_code=401, detail="Unknown user")
    u = _USERS[username]
    access = create_access_token(username, u["role"])
    return {"accessToken": access, "tokenType": "bearer"}
