import logging
import json
import os
import secrets as _secrets
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
# Only load a local .env (do not inherit root backend .env with PORT=3000)
_local_env = BASE_DIR / ".env"
if _local_env.exists():
    load_dotenv(_local_env)
# Do not inherit root .env (backend uses different DB credentials)

logger = logging.getLogger(__name__)


def env(key: str, default=None):
    return os.getenv(key, default)


PORT = int(env("AGGREGATOR_PORT", "8006"))
# No hardcoded credential defaults: DATABASE_URL must be provided via env/.env.
DATABASE_URL = env("DATABASE_URL")
ASYNC_DATABASE_URL = (
    DATABASE_URL.replace("postgresql://", "postgresql+asyncpg://").replace("?schema=public", "")
    if DATABASE_URL
    else None
)
REDIS_URL = env("REDIS_URL", "redis://localhost:6379")
ENV = env("NODE_ENV", env("ENV", "development"))
IS_PRODUCTION = ENV.strip().lower() == "production"


def _ephemeral_secret(name: str) -> str:
    """Non-production fallback: per-process random secret (never a known default)."""
    logger.warning(
        "%s is not set; generating an ephemeral %s secret for this process "
        "(tokens/secrets will not survive restarts). Set it explicitly for anything durable.",
        name,
        "encryption" if "SECRET_KEY" in name else "JWT",
    )
    return _secrets.token_urlsafe(48)


SECRET_KEY = env("AGGREGATOR_SECRET_KEY") or (None if IS_PRODUCTION else _ephemeral_secret("AGGREGATOR_SECRET_KEY"))
JWT_SECRET = env("JWT_SECRET") or (None if IS_PRODUCTION else _ephemeral_secret("JWT_SECRET"))
JWT_ALGORITHM = "HS256"
JWT_ACCESS_EXPIRY_MINUTES = int(env("JWT_ACCESS_EXPIRY_MINUTES", "15"))
REFRESH_TOKEN_DAYS = int(env("REFRESH_TOKEN_DAYS", "7"))
AGGREGATOR_SCHEMA = env("AGGREGATOR_SCHEMA", "api_aggregator")
DB_ROLE = env("AGGREGATOR_DB_ROLE", "api_aggregator_role")
# Password for the restricted runtime role. No default — set via env/.env.
DB_ROLE_PASSWORD = env("AGGREGATOR_DB_PASSWORD")
# Dev-only escape hatch: when the bootstrap user cannot provision the
# restricted role (e.g. local `warren` lacking CREATEROLE), allow running
# runtime queries over the privileged connection. NEVER honored in
# production (validate_config rejects it). Default off.
ALLOW_PRIVILEGED_DB_FALLBACK = env("AGGREGATOR_ALLOW_PRIVILEGED_DB_FALLBACK") == "1"
DISCOVERY_INTERVAL_SECONDS = int(env("DISCOVERY_INTERVAL_SECONDS", "60"))
HEALTH_CHECK_INTERVAL_SECONDS = int(env("HEALTH_CHECK_INTERVAL_SECONDS", "30"))
DEFAULT_PROVIDER_TIMEOUT_MS = int(env("DEFAULT_PROVIDER_TIMEOUT_MS", "5000"))
CIRCUIT_FAILURE_THRESHOLD = int(env("CIRCUIT_FAILURE_THRESHOLD", "5"))
CIRCUIT_COOLDOWN_SECONDS = int(env("CIRCUIT_COOLDOWN_SECONDS", "30"))
RATE_LIMIT_DEFAULT_RPM = int(env("RATE_LIMIT_DEFAULT_RPM", "60"))
RATE_LIMIT_PROVIDER_RPM = json.loads(env("RATE_LIMIT_PROVIDER_RPM", "{}"))
RATE_LIMIT_ENDPOINT_RPM = json.loads(env("RATE_LIMIT_ENDPOINT_RPM", "{}"))
RATE_LIMIT_CLIENT_RPM = int(env("RATE_LIMIT_CLIENT_RPM", "1000"))
CACHE_DEFAULT_TTL_SECONDS = int(env("CACHE_DEFAULT_TTL_SECONDS", "60"))
CACHE_ENABLED = env("CACHE_ENABLED", "true").lower() == "true"
CACHE_DEDUP_CONCURRENT = env("CACHE_DEDUP_CONCURRENT", "true").lower() == "true"
# Trusted internal-service allowlist for SSRF exemption (Compose service DNS
# names or IPs that legitimately need internal access).
TRUSTED_INTERNAL_HOSTS = {h.strip().lower() for h in env("TRUSTED_INTERNAL_HOSTS", "").split(",") if h.strip()}
LOG_LEVEL = env("LOG_LEVEL", "INFO")

# Aggregation execution limits
AGGREGATOR_MAX_PROVIDERS = int(env("AGGREGATOR_MAX_PROVIDERS", "20"))
AGGREGATOR_MAX_CONCURRENT_PROVIDERS = int(env("AGGREGATOR_MAX_CONCURRENT_PROVIDERS", "10"))
AGGREGATOR_PER_PROVIDER_CONCURRENCY = int(env("AGGREGATOR_PER_PROVIDER_CONCURRENCY", "3"))
AGGREGATOR_MIN_TIMEOUT_MS = int(env("AGGREGATOR_MIN_TIMEOUT_MS", "500"))
AGGREGATOR_MAX_TIMEOUT_MS = int(env("AGGREGATOR_MAX_TIMEOUT_MS", "120000"))
AGGREGATOR_DEFAULT_TIMEOUT_MS = int(env("AGGREGATOR_DEFAULT_TIMEOUT_MS", "5000"))
AGGREGATOR_REQUEST_DEADLINE_MS = int(env("AGGREGATOR_REQUEST_DEADLINE_MS", "30000"))
_acceptable_statuses_raw = env("AGGREGATOR_ACCEPTABLE_STATUSES", "200,201,202,204")
AGGREGATOR_ACCEPTABLE_STATUSES = {
    int(s.strip()) for s in _acceptable_statuses_raw.split(",") if s.strip().isdigit()
} or {200, 201, 202, 204}

# Explicit CORS allowlist (comma-separated). Never wildcard-with-credentials.
_cors_raw = env("CORS_ALLOW_ORIGINS")
if _cors_raw is None:
    CORS_ALLOW_ORIGINS = [] if IS_PRODUCTION else ["http://localhost:5173"]
else:
    CORS_ALLOW_ORIGINS = [o.strip() for o in _cors_raw.split(",") if o.strip()]

_WEAK_MARKERS = (
    "dev-secret",
    "dev-jwt",
    "change-me",
    "changeme",
    "your-super-secret",
    "placeholder",
    "example",
    "letmein",
    "admin123",
)


def _require_strong(value, name: str, min_len: int):
    if not value:
        raise RuntimeError(f"{name} is required in production but is not set")
    if len(value) < min_len:
        raise RuntimeError(f"{name} is too weak (minimum {min_len} characters required in production)")
    low = value.lower()
    if any(m in low for m in _WEAK_MARKERS):
        raise RuntimeError(f"{name} looks like a development placeholder; set a strong unique secret in production")


def validate_config():
    """Fail loudly on missing/weak configuration. Called at startup (main.py).

    Production is strict: no defaults are invented for secrets, the database
    URL, the restricted-role password, CORS origins, or the admin account.
    """
    if not DATABASE_URL:
        raise RuntimeError(
            "DATABASE_URL is required (no hardcoded default). "
            "Set it in the environment or apps/api-aggregator/.env"
        )
    if ASYNC_DATABASE_URL is None:
        raise RuntimeError("DATABASE_URL could not be converted to an async SQLAlchemy URL")
    if not IS_PRODUCTION:
        return
    _require_strong(SECRET_KEY, "AGGREGATOR_SECRET_KEY", 32)
    _require_strong(JWT_SECRET, "JWT_SECRET", 32)
    if SECRET_KEY == JWT_SECRET:
        raise RuntimeError("AGGREGATOR_SECRET_KEY and JWT_SECRET must be different values")
    _require_strong(DB_ROLE_PASSWORD, "AGGREGATOR_DB_PASSWORD", 16)
    if ALLOW_PRIVILEGED_DB_FALLBACK:
        raise RuntimeError(
            "AGGREGATOR_ALLOW_PRIVILEGED_DB_FALLBACK must not be set in production "
            "(privileged-connection fallback is a development-only escape hatch)"
        )
    if not CORS_ALLOW_ORIGINS or "*" in CORS_ALLOW_ORIGINS:
        raise RuntimeError("CORS_ALLOW_ORIGINS must list explicit trusted origins in production (wildcard is not allowed)")
    admin_pw = env("AGGREGATOR_ADMIN_PASSWORD")
    _require_strong(admin_pw, "AGGREGATOR_ADMIN_PASSWORD", 12)


# Known services for auto-discovery
DISCOVERY_TARGETS = [
    {"id": "anime-backend", "name": "Anime Backend", "protocol": "rest", "base_url_env": "ANIME_BACKEND_URL", "default_url": "http://localhost:3000", "health_path": "/api/health", "capabilities": ["metadata", "episodes", "stream"], "priority": 1},
    {"id": "shivra", "name": "Shivra", "protocol": "rest", "base_url_env": "SHIVRA_API_URL", "default_url": "http://127.0.0.1:8005", "health_path": "/health", "capabilities": ["dub", "embed"], "priority": 5},
    {"id": "kuhi", "name": "Kuhi", "protocol": "rest", "base_url_env": "KUHI_API_URL", "default_url": "http://localhost:8000", "health_path": "/", "capabilities": ["stream"], "priority": 4},
    {"id": "miruro", "name": "Miruro", "protocol": "rest", "base_url_env": "MIRURO_API_URL", "default_url": "http://localhost:8001", "health_path": "/", "capabilities": ["stream"], "priority": 3},
    {"id": "moviebox", "name": "MovieBox", "protocol": "rest", "base_url_env": "MOVIEBOX_API_URL", "default_url": "http://localhost:8002", "health_path": "/health", "capabilities": ["movie", "series"], "priority": 2},
    {"id": "anivexa", "name": "Anivexa", "protocol": "rest", "base_url_env": "ANIVEXA_BASE_URL", "default_url": "http://localhost:4000", "health_path": "/", "capabilities": ["stream"], "priority": 2},
    {"id": "anilist", "name": "AniList", "protocol": "graphql", "base_url_env": "ANILIST_API_URL", "default_url": "https://graphql.anilist.co", "health_path": None, "capabilities": ["metadata"], "priority": 1},
    # External catalog APIs consumed by the backend (discovered Stage 5).
    # Catalog scanning/sync stays backend-owned; the aggregator only covers
    # these as queryable REST providers.
    {"id": "consumet", "name": "Consumet", "protocol": "rest", "base_url_env": "CONSUMET_API_URL", "default_url": "https://api.consumet.org", "health_path": "/", "capabilities": ["metadata", "episodes"], "priority": 2},
    {"id": "anikoto", "name": "Anikoto", "protocol": "rest", "base_url_env": "ANIKOTO_API_URL", "default_url": "https://anikotoapi.site", "health_path": "/", "capabilities": ["metadata"], "priority": 6},
]
