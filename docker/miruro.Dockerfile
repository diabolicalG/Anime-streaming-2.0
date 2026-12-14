# Miruro sidecar (port 8001 — distinct from kuhi 8000 and moviebox 8002).
# Build context: repository root. The submodule's own Dockerfile defaults
# to port 8000, which collides with kuhi, so Miruro is containerised here.
FROM python:3.12-slim

WORKDIR /app

COPY "Miruro API/requirements.txt" ./requirements.txt
# stealth_client.py also imports wreq, which the submodule requirements miss.
RUN pip install --no-cache-dir -r requirements.txt wreq

COPY "Miruro API/api.py" ./
COPY "Miruro API/stealth_client.py" ./
COPY "Miruro API/miruro_session.py" ./
COPY "Miruro API/miruro_resilience.py" ./
COPY "Miruro API/miruro_ratelimit.py" ./
COPY "Miruro API/cloudflare_bypass.py" ./

EXPOSE 8001

CMD ["uvicorn", "api:app", "--host", "0.0.0.0", "--port", "8001"]
