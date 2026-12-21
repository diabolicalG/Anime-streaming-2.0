import base64
import hashlib
import re
import uuid
from datetime import UTC, datetime, timedelta

from cryptography.fernet import Fernet
from jose import jwt, JWTError
from passlib.context import CryptContext

from .config import JWT_ACCESS_EXPIRY_MINUTES, JWT_ALGORITHM, JWT_SECRET, SECRET_KEY

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

_URL_CRED_RE = re.compile(r"(://)[^/@\s:]+(?::[^/@\s]*)?@")


def redact(text) -> str:
    """Strip credentials from URLs embedded in error/diagnostic strings.

    Provider base URLs may contain userinfo; upstream/DB exceptions often echo
    the full URL. Never let those reach API responses or logs.
    """
    if text is None:
        return ""
    return _URL_CRED_RE.sub(r"\1***@", str(text))


# Fernet key derived from SECRET_KEY, built lazily so that a missing
# production secret surfaces as validate_config()'s clear RuntimeError
# instead of an import-time AttributeError deep in module initialization.
_fernet = None


def _get_fernet() -> Fernet:
    global _fernet
    if _fernet is None:
        if not SECRET_KEY:
            raise RuntimeError("AGGREGATOR_SECRET_KEY is not set; cannot encrypt/decrypt provider secrets")
        digest = hashlib.sha256(SECRET_KEY.encode()).digest()
        _fernet = Fernet(base64.urlsafe_b64encode(digest))
    return _fernet


def encrypt_secret(value: str) -> str:
    return _get_fernet().encrypt(value.encode()).decode()


def decrypt_secret(token: str) -> str:
    return _get_fernet().decrypt(token.encode()).decode()


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)


def create_access_token(subject: str, role: str = "viewer") -> str:
    expire = datetime.now(UTC) + timedelta(minutes=JWT_ACCESS_EXPIRY_MINUTES)
    payload = {"sub": subject, "role": role, "exp": expire, "type": "access", "jti": str(uuid.uuid4())}
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def create_refresh_token(subject: str, family_id: str | None = None) -> str:
    """Create a refresh token with a JTI and optional family id.

    If family_id is None, a new family is started (the token's JTI becomes
    the family id). Otherwise the token joins the existing family.
    """
    jti = str(uuid.uuid4())
    if family_id is None:
        family_id = jti
    expire = datetime.now(UTC) + timedelta(days=7)
    payload = {
        "sub": subject,
        "exp": expire,
        "type": "refresh",
        "jti": jti,
        "family": family_id,
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def decode_refresh_token(token: str) -> dict:
    """Decode + verify a *refresh* token. Raises on bad signature/expiry/type."""
    payload = decode_token(token)
    if payload.get("type") != "refresh":
        raise ValueError("not a refresh token")
    return payload


def decode_token(token: str) -> dict:
    return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
