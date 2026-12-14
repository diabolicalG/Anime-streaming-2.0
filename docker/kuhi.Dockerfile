# Kuhi sidecar (port 8000). Build context: repository root.
FROM python:3.12-slim

WORKDIR /app

COPY apps/kuhi-api/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY apps/kuhi-api/src ./src
COPY apps/kuhi-api/assets ./assets

EXPOSE 8000

CMD ["uvicorn", "src.main:app", "--host", "0.0.0.0", "--port", "8000"]
