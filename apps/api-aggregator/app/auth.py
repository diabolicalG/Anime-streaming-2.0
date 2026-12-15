import logging
import os

from .config import IS_PRODUCTION
from .security import create_access_token, create_refresh_token, decode_token, hash_password, verify_password

logger = logging.getLogger(__name__)

# username -> env var holding its password, and its role
_USER_SPECS = [
    ("admin", "AGGREGATOR_ADMIN_PASSWORD", "admin"),
    ("operator", "AGGREGATOR_OPERATOR_PASSWORD", "operator"),
    ("viewer", "AGGREGATOR_VIEWER_PASSWORD", "viewer"),
]

_users_cache = None
_dev_warned = False


def get_users() -> dict:
    """Return the user store, built from environment passwords.

    Production: accounts exist ONLY when their password env var is set
    (validate_config additionally requires the admin password). There are
    no default credentials in production.

    Non-production: accounts without an env password fall back to
    username-as-password dev credentials (with a one-time loud warning).
    """
    global _users_cache, _dev_warned
    if _users_cache is not None:
        return _users_cache
    users = {}
    for username, env_key, role in _USER_SPECS:
        pw = os.getenv(env_key)
        if pw:
            users[username] = {"username": username, "password_hash": hash_password(pw), "role": role}
        elif not IS_PRODUCTION:
            users[username] = {"username": username, "password_hash": hash_password(username), "role": role}
            if not _dev_warned:
                logger.warning(
                    "Dev-only default accounts are enabled (username-as-password). "
                    "Set AGGREGATOR_ADMIN_PASSWORD / AGGREGATOR_OPERATOR_PASSWORD / "
                    "AGGREGATOR_VIEWER_PASSWORD to override; defaults never exist in production."
                )
                _dev_warned = True
        # production + unset password -> account does not exist (fail closed)
    _users_cache = users
    return users


def reset_users_cache():
    global _users_cache
    _users_cache = None


# Precomputed dummy hash so authenticate() always runs a verify (timing).
_DUMMY_HASH = None


def _dummy_hash() -> str:
    global _DUMMY_HASH
    if _DUMMY_HASH is None:
        _DUMMY_HASH = hash_password("dummy-password-for-timing-equalization")
    return _DUMMY_HASH


def authenticate(username: str, password: str):
    users = get_users()
    u = users.get(username)
    # Always verify (against a dummy hash for unknown users) to blunt
    # username-enumeration timing attacks.
    ok = verify_password(password, u["password_hash"] if u else _dummy_hash())
    if not u or not ok:
        return None
    return u


def issue_tokens(username: str):
    u = get_users()[username]
    return create_access_token(username, u["role"]), create_refresh_token(username)


def decode_access_token(token: str) -> dict:
    """Decode + verify an *access* token. Raises on bad signature/expiry/type."""
    payload = decode_token(token)
    if payload.get("type") != "access":
        raise ValueError("not an access token")
    return payload


def get_role_from_token(token: str) -> str:
    """Authoritative role from the user store (not the token payload)."""
    payload = decode_access_token(token)
    user = get_users().get(payload.get("sub"))
    if user is None:
        raise ValueError("unknown token subject")
    return user["role"]


def get_subject_from_token(token: str) -> str:
    payload = decode_access_token(token)
    if payload.get("sub") not in get_users():
        raise ValueError("unknown token subject")
    return payload.get("sub")
