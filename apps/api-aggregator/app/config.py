import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
# Only load a local .env (do not inherit root backend .env with PORT=3000)
_local_env = BASE_DIR / ".env"
if _local_env.exists():
    load_dotenv(_local_env)
# Do not inherit root .env (backend uses different DB credentials)


def env(key: str, default=None):
    return os.getenv(key, default)


PORT = int(env("AGGREGATOR_PORT", "8006"))
DATABASE_URL = env("DATABASE_URL", "postgresql://warren:Warren12546$$@localhost:5432/mydb?schema=public")
# async driver
ASYNC_DATABASE_URL = DATABASE_URL.replace("postgresql://", "postgresql+asyncpg://").replace("?schema=public", "")
REDIS_URL = env("REDIS_URL", "redis://localhost:6379")
SECRET_KEY = env("AGGREGATOR_SECRET_KEY", "dev-secret-key-change-in-production-32chars!!")
JWT_SECRET = env("JWT_SECRET", "dev-jwt-secret-change-in-production")
JWT_ALGORITHM = "HS256"
JWT_ACCESS_EXPIRY_MINUTES = int(env("JWT_ACCESS_EXPIRY_MINUTES", "15"))
AGGREGATOR_SCHEMA = env("AGGREGATOR_SCHEMA", "api_aggregator")
DB_ROLE = env("AGGREGATOR_DB_ROLE", "api_aggregator_role")
DISCOVERY_INTERVAL_SECONDS = int(env("DISCOVERY_INTERVAL_SECONDS", "60"))
HEALTH_CHECK_INTERVAL_SECONDS = int(env("HEALTH_CHECK_INTERVAL_SECONDS", "30"))
DEFAULT_PROVIDER_TIMEOUT_MS = int(env("DEFAULT_PROVIDER_TIMEOUT_MS", "5000"))
CIRCUIT_FAILURE_THRESHOLD = int(env("CIRCUIT_FAILURE_THRESHOLD", "5"))
CIRCUIT_COOLDOWN_SECONDS = int(env("CIRCUIT_COOLDOWN_SECONDS", "30"))
RATE_LIMIT_DEFAULT_RPM = int(env("RATE_LIMIT_DEFAULT_RPM", "60"))
CACHE_DEFAULT_TTL_SECONDS = int(env("CACHE_DEFAULT_TTL_SECONDS", "60"))
LOG_LEVEL = env("LOG_LEVEL", "INFO")
ENV = env("NODE_ENV", env("ENV", "development"))

# Known services for auto-discovery
DISCOVERY_TARGETS = [
    {"id": "anime-backend", "name": "Anime Backend", "protocol": "rest", "base_url_env": "ANIME_BACKEND_URL", "default_url": "http://localhost:3000", "health_path": "/api/health", "capabilities": ["metadata", "episodes", "stream"], "priority": 1},
    {"id": "shivra", "name": "Shivra", "protocol": "rest", "base_url_env": "SHIVRA_API_URL", "default_url": "http://127.0.0.1:8005", "health_path": "/health", "capabilities": ["dub", "embed"], "priority": 5},
    {"id": "kuhi", "name": "Kuhi", "protocol": "rest", "base_url_env": "KUHI_API_URL", "default_url": "http://localhost:8000", "health_path": "/health", "capabilities": ["stream"], "priority": 4},
    {"id": "miruro", "name": "Miruro", "protocol": "rest", "base_url_env": "MIRURO_API_URL", "default_url": "http://localhost:8001", "health_path": "/", "capabilities": ["stream"], "priority": 3},
    {"id": "moviebox", "name": "MovieBox", "protocol": "rest", "base_url_env": "MOVIEBOX_API_URL", "default_url": "http://localhost:8002", "health_path": "/health", "capabilities": ["movie", "series"], "priority": 2},
    {"id": "anivexa", "name": "Anivexa", "protocol": "rest", "base_url_env": "ANIVEXA_BASE_URL", "default_url": "http://localhost:4000", "health_path": "/", "capabilities": ["stream"], "priority": 2},
    {"id": "anilist", "name": "AniList", "protocol": "graphql", "base_url_env": "ANILIST_API_URL", "default_url": "https://graphql.anilist.co", "health_path": None, "capabilities": ["metadata"], "priority": 1},
]
