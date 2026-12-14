# MovieBox sidecar (port 8002). Build context: repository root.
FROM python:3.12-slim

WORKDIR /app

COPY moviebox-mobile-api/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY moviebox-mobile-api/moviebox_api_server.py ./moviebox_api_server.py

EXPOSE 8002

CMD ["uvicorn", "moviebox_api_server:app", "--host", "0.0.0.0", "--port", "8002"]
