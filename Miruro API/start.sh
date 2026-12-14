#!/usr/bin/env bash
# Startup script for the standalone Miruro-API service.
#
# Loads proxy configuration from the Anime Streaming backend .env and
# exports HTTP_PROXY / HTTPS_PROXY / NO_PROXY before launching uvicorn, so
# that the Python Miruro API (httpx + curl_cffi/libcurl) actually receives
# the configured outbound proxy settings.
#
# This script does NOT invent a proxy endpoint. If MIRURO_PROXY_URL is empty,
# no proxy is used and all outbound requests go direct.
#
# Local communication from the Node.js backend to http://127.0.0.1:8002 is
# unaffected: Node's native fetch does not use HTTP_PROXY, and the Miruro
# provider targets only localhost.

set -euo pipefail

MIRURO_API_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_ENV_FILE="/home/diabolicalg/Anime-streaming/apps/backend/.env"

# Load backend .env if it exists so MIRURO_PROXY_URL / MIRURO_NO_PROXY are
# available in this shell.
if [[ -f "$BACKEND_ENV_FILE" ]]; then
  # shellcheck disable=SC1090
  set -a
  . "$BACKEND_ENV_FILE"
  set +a
fi

# Export proxy variables so httpx (trust_env=True by default) and
# curl_cffi (libcurl) pick them up for outbound requests to AniList and
# miruro.tv.
if [[ -n "${MIRURO_PROXY_URL:-}" ]]; then
  export HTTP_PROXY="$MIRURO_PROXY_URL"
  export HTTPS_PROXY="$MIRURO_PROXY_URL"
fi
export NO_PROXY="${MIRURO_NO_PROXY:-localhost,127.0.0.1}"

cd "$MIRURO_API_DIR"
exec .venv/bin/python -m uvicorn api:app --host 127.0.0.1 --port 8002
