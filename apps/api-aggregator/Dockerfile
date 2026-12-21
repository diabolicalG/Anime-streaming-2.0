FROM python:3.12-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .

# Port is configured via AGGREGATOR_PORT (app reads AGGREGATOR_PORT, not PORT).
# Docker compose uses expose (not ports) so the aggregator is reachable only
# via the internal Compose network.
ENV AGGREGATOR_PORT=8006
EXPOSE 8006

# Production: no --reload. Dev override via `docker compose -f docker-compose.dev.yml up`.
CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${AGGREGATOR_PORT:-8006}"]
