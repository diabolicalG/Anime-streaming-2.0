from .security import hash_password, verify_password, create_access_token, create_refresh_token, decode_token

# In-memory user store (seeded)
_USERS = {
    "admin": {"username": "admin", "password_hash": hash_password("admin"), "role": "admin"},
    "operator": {"username": "operator", "password_hash": hash_password("operator"), "role": "operator"},
    "viewer": {"username": "viewer", "password_hash": hash_password("viewer"), "role": "viewer"},
}


def authenticate(username: str, password: str):
    u = _USERS.get(username)
    if not u:
        return None
    if not verify_password(password, u["password_hash"]):
        return None
    return u


def issue_tokens(username: str):
    u = _USERS[username]
    return create_access_token(username, u["role"]), create_refresh_token(username)


def get_role_from_token(token: str) -> str:
    payload = decode_token(token)
    return payload.get("role", "viewer")


def get_subject_from_token(token: str) -> str:
    payload = decode_token(token)
    return payload.get("sub")
