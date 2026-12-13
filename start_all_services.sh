#!/bin/bash
# Start all services for Anime-streaming 2.0

echo "=== Starting all services ==="

# Start Redis if not running
if ! redis-cli ping > /dev/null 2>&1; then
    redis-server --daemonize yes
    echo "Redis started"
else
    echo "Redis already running"
fi

# PostgreSQL should already be running
echo "PostgreSQL: online"

# Start Anivexa API (port 4000)
if ! curl -s --max-time 2 http://localhost:4000/ > /dev/null 2>&1; then
    cd /home/warren/Anime-streaming\ 2.0/apps/anivexa-api
    PORT=4000 nohup node server.js > /tmp/anivexa.log 2>&1 &
    echo "Anivexa API started on port 4000"
else
    echo "Anivexa API already running on port 4000"
fi

# Start Kuhi API (port 8000)
if ! curl -s --max-time 2 http://localhost:8000/health > /dev/null 2>&1; then
    cd /home/warren/Anime-streaming\ 2.0/apps/kuhi-api
    nohup ./.venv/bin/python3 -m uvicorn src.main:app --host 0.0.0.0 --port 8000 > /tmp/kuhi.log 2>&1 &
    echo "Kuhi API started on port 8000"
else
    echo "Kuhi API already running on port 8000"
fi

# Start Miruro API (port 8001)
if ! curl -s --max-time 2 http://localhost:8001/ > /dev/null 2>&1; then
    cd /home/warren/Anime-streaming\ 2.0/Miruro\ API
    nohup ./.venv/bin/python3 -m uvicorn api:app --host 0.0.0.0 --port 8001 > /tmp/miruro.log 2>&1 &
    echo "Miruro API started on port 8001"
else
    echo "Miruro API already running on port 8001"
fi

# Start MovieBox API (port 8002)
if ! curl -s --max-time 2 http://localhost:8002/health > /dev/null 2>&1; then
    cd /home/warren/Anime-streaming\ 2.0/moviebox-mobile-api
    nohup ./venv/bin/python -m uvicorn moviebox_api_server:app --host 0.0.0.0 --port 8002 > /tmp/moviebox.log 2>&1 &
    echo "MovieBox API started on port 8002"
else
    echo "MovieBox API already running on port 8002"
fi

echo "=== All services started ==="
echo "  Redis:     localhost:6379"
echo "  PostgreSQL: localhost:5432"
echo "  Anivexa:   http://localhost:4000"
echo "  Kuhi:      http://localhost:8000"
echo "  Miruro:    http://localhost:8001"
echo "  MovieBox:  http://localhost:8002"
echo "  Backend:   http://localhost:3000 (run 'npm run dev:server' separately)"
