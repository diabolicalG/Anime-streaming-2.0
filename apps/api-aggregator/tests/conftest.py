import os

# Test environment must be set BEFORE any app.* module is imported
# (config.py reads env at import time). Values are throwaway test-only.
os.environ.setdefault("NODE_ENV", "test")
os.environ.setdefault("DATABASE_URL", "postgresql://test:test@localhost:5432/testdb?schema=public")
os.environ.setdefault("AGGREGATOR_SECRET_KEY", "test-encryption-secret-for-unit-tests-0123456789")
os.environ.setdefault("JWT_SECRET", "test-jwt-secret-for-unit-tests-0123456789abcdef")
os.environ.setdefault("AGGREGATOR_DB_PASSWORD", "test-db-role-password-0123456789")
os.environ.setdefault("CORS_ALLOW_ORIGINS", "http://trusted.example")

import asyncio

import pytest


@pytest.fixture(scope="session")
def event_loop():
    loop = asyncio.new_event_loop()
    yield loop
    loop.close()
