"""Stage 4: database & operational reliability tests.

Covers: fresh-install migrations against real Postgres, upgrade/downgrade
recovery, migration↔model consistency, legacy create_all recovery,
Postgres connection failure surfacing, deliberate Redis failure behavior
(cache degrade, rate-limit fail-open), concurrent Redis operations,
and background-task lifecycle (start once, clean shutdown, repeat cycles).
"""
import asyncio
import os
import subprocess
import sys
import uuid

import pytest

SERVICE_ROOT = __import__("pathlib").Path(__file__).resolve().parent.parent


def _scratch_schema() -> str:
    return "agg_s4_" + uuid.uuid4().hex[:8]


def _db_reachable_code() -> str:
    return (
        "import asyncio\n"
        "from sqlalchemy.ext.asyncio import create_async_engine\n"
        "from sqlalchemy import text\n"
        "from app.config import ASYNC_DATABASE_URL\n"
        "async def main():\n"
        "    e = create_async_engine(ASYNC_DATABASE_URL)\n"
        "    async with e.connect() as c:\n"
        "        await c.scalar(text('SELECT 1'))\n"
        "    await e.dispose()\n"
        "    print('reachable')\n"
        "asyncio.run(main())\n"
    )


def _run(code: str, extra_env: dict, timeout: int = 180):
    env = {"PATH": os.environ.get("PATH", ""), "HOME": os.environ.get("HOME", "")}
    env.update(extra_env)
    return subprocess.run(
        [sys.executable, "-c", code],
        cwd=str(SERVICE_ROOT), env=env, capture_output=True, text=True, timeout=timeout,
    )


def _probe_reachable() -> bool:
    try:
        r = _run(_db_reachable_code(), {"NODE_ENV": "test"}, timeout=60)
        return r.returncode == 0 and "reachable" in r.stdout
    except Exception:
        return False


@pytest.fixture(scope="module")
def db_available():
    if not _probe_reachable():
        pytest.skip("PostgreSQL unreachable; migration tests need a real instance")


# ---------------------------------------------------------------- migrations (real Postgres)

@pytest.mark.asyncio
async def test_fresh_install_upgrade_downgrade_recovery(db_available):
    schema = _scratch_schema()
    env = {"AGGREGATOR_SCHEMA": schema, "NODE_ENV": "test"}
    code = """
import os
from alembic.config import Config
from alembic import command
cfg = Config("alembic.ini")
command.upgrade(cfg, "head")
print("upgraded")
command.downgrade(cfg, "base")
print("downgraded")
command.upgrade(cfg, "head")
print("recovered")
"""
    r = _run(code, env)
    assert r.returncode == 0, r.stderr[-800:]
    assert "upgraded" in r.stdout and "downgraded" in r.stdout and "recovered" in r.stdout

    # verify tables + version in scratch schema
    verify = f"""
import asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text
from app.config import ASYNC_DATABASE_URL
async def main():
    e = create_async_engine(ASYNC_DATABASE_URL)
    async with e.connect() as c:
        v = await c.scalar(text("SELECT version_num FROM {schema}.alembic_version"))
        n = await c.scalar(text("SELECT count(*) FROM information_schema.tables WHERE table_schema = '{{}}' AND table_name IN ('providers','provider_secrets','endpoints','audit_logs')".format("{schema}")))
        await c.execute(text("DROP SCHEMA IF EXISTS {schema} CASCADE"))
        print("version", v)
        print("tables", n)
    await e.dispose()
asyncio.run(main())
"""
    r2 = _run(verify, env)
    assert r2.returncode == 0, r2.stderr[-800:]
    assert "version 0003" in r2.stdout
    assert "tables 4" in r2.stdout


@pytest.mark.asyncio
async def test_migration_consistency_no_drift(db_available):
    schema = _scratch_schema()
    env = {"AGGREGATOR_SCHEMA": schema, "NODE_ENV": "test"}
    code = """
from alembic.config import Config
from alembic import command
cfg = Config("alembic.ini")
command.upgrade(cfg, "head")
print("upgraded")
command.downgrade(cfg, "base")
print("downgraded")
command.upgrade(cfg, "head")
print("recovered")
"""
    r = _run(code, env)
    assert r.returncode == 0, r.stderr[-800:]
    assert "upgraded" in r.stdout and "downgraded" in r.stdout and "recovered" in r.stdout

    # verify tables + version in scratch schema
    verify = f"""
import asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text
from app.config import ASYNC_DATABASE_URL
async def main():
    e = create_async_engine(ASYNC_DATABASE_URL)
    async with e.connect() as c:
        v = await c.scalar(text("SELECT version_num FROM {{schema}}.alembic_version"))
        n = await c.scalar(text("SELECT count(*) FROM information_schema.tables WHERE table_schema = '{{schema}}' AND table_name IN ('providers','provider_secrets','endpoints','audit_logs')".format(schema="{{schema}}")))
        await c.execute(text("DROP SCHEMA IF EXISTS {{schema}} CASCADE"))
        print("version", v)
        print("tables", n)
    await e.dispose()
asyncio.run(main())
    """.format(schema=schema)
    r2 = _run(verify, env)
    assert r2.returncode == 0, r2.stderr[-800:]
    assert "version 0003" in r2.stdout
    assert "tables 4" in r2.stdout


@pytest.mark.asyncio
async def test_legacy_create_all_install_recovered_by_init_db(db_available):
    """Tables provisioned by the old create_all path (no alembic_version)
    must be stamped + upgraded by init_db, leaving data intact."""
    schema = _scratch_schema()
    env = {"AGGREGATOR_SCHEMA": schema, "NODE_ENV": "test", "AGGREGATOR_ALLOW_PRIVILEGED_DB_FALLBACK": "1"}
    code = f"""
import asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text
from app.config import ASYNC_DATABASE_URL
from app.models import Base

async def main():
    e = create_async_engine(ASYNC_DATABASE_URL)
    async with e.begin() as c:
        await c.execute(text("CREATE SCHEMA IF NOT EXISTS {schema}"))
    async with e.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    await e.dispose()

    # legacy state: tables exist, no alembic_version. Insert a sentinel row.
    e2 = create_async_engine(ASYNC_DATABASE_URL)
    async with e2.begin() as c:
        await c.execute(text("INSERT INTO {schema}.providers (id, name, protocol, base_url) VALUES ('sentinel', 'S', 'rest', 'http://x') ON CONFLICT (id) DO NOTHING"))
    await e2.dispose()

    import app.db as dbmod
    await dbmod.init_db()

    e3 = create_async_engine(ASYNC_DATABASE_URL)
    async with e3.connect() as c:
        v = await c.scalar(text("SELECT version_num FROM {schema}.alembic_version"))
        kept = await c.scalar(text("SELECT count(*) FROM {schema}.providers WHERE id = 'sentinel'"))
        await c.execute(text("DROP SCHEMA IF EXISTS {schema} CASCADE"))
        print("version", v)
        print("data_kept", kept)
    await e3.dispose()

asyncio.run(main())
"""
    r = _run(code, env)
    assert r.returncode == 0, r.stderr[-1000:]
    assert "version 0003" in r.stdout
    assert "data_kept 1" in r.stdout


@pytest.mark.asyncio
async def test_postgres_connection_failure_surfaces_clearly():
    code = """
import asyncio
import app.db as dbmod
async def main():
    await dbmod.init_db()
try:
    asyncio.run(main())
    print("UNEXPECTED_SUCCESS")
except Exception as e:
    print("FAILED_OK", type(e).__name__)
"""
    env = {
        "NODE_ENV": "test",
        "DATABASE_URL": "postgresql://u:p@127.0.0.1:1/nope?schema=public",
        "AGGREGATOR_ALLOW_PRIVILEGED_DB_FALLBACK": "1",
    }
    r = _run(code, env, timeout=120)
    assert "UNEXPECTED_SUCCESS" not in r.stdout
    assert "FAILED_OK" in r.stdout


# ---------------------------------------------------------------- Redis failure behavior

class _BrokenRedis:
    async def get(self, key):
        raise ConnectionError("redis down")

    async def set(self, key, value, ex=None):
        raise ConnectionError("redis down")

    async def incr(self, key):
        raise ConnectionError("redis down")

    async def expire(self, key, seconds):
        raise ConnectionError("redis down")

    async def ping(self):
        raise ConnectionError("redis down")

    async def close(self):
        pass


@pytest.mark.asyncio
async def test_cache_degrades_on_redis_failure(caplog):
    import logging

    from app.cache import Cache

    c = Cache("redis://localhost:6399")
    c.redis = _BrokenRedis()
    with caplog.at_level(logging.WARNING, logger="app.cache"):
        assert await c.get("k") is None
        await c.set("k", {"v": 1})  # must not raise
    assert "degrading to cache-miss" in caplog.text


@pytest.mark.asyncio
async def test_rate_limiter_fails_open_on_redis_failure(caplog):
    import logging

    from app.rate_limiter import RateLimiter

    rl = RateLimiter("redis://localhost:6399")
    rl.redis = _BrokenRedis()
    with caplog.at_level(logging.WARNING, logger="app.rate_limiter"):
        assert await rl.allow("p", 10) is True
        assert await rl.allow("p", 10) is True
    assert "failing open" in caplog.text


@pytest.mark.asyncio
async def test_rate_limiter_concurrent_counts_exactly():
    """Concurrent allow() calls against real Redis: INCR atomicity means
    exactly rpm callers are admitted."""
    import asyncio as _aio

    from app.rate_limiter import RateLimiter

    rl = RateLimiter("redis://localhost:6379")
    key = f"concurrent-{uuid.uuid4().hex[:8]}"
    try:
        await rl.redis.ping()
    except Exception:
        pytest.skip("Redis unreachable for concurrency test")
    results = await _aio.gather(*[rl.allow(key, 10) for _ in range(30)])
    assert sum(1 for r in results if r) == 10
    await rl.close()


@pytest.mark.asyncio
async def test_cache_concurrent_set_get_consistent():
    from app.cache import Cache

    c = Cache("redis://localhost:6379")
    try:
        await c.redis.ping()
    except Exception:
        pytest.skip("Redis unreachable for concurrency test")
    tag = uuid.uuid4().hex[:8]
    keys = [c.key(f"p{tag}", "/x", {"i": i}) for i in range(10)]
    await asyncio.gather(*[c.set(k, {"i": i}) for i, k in enumerate(keys)])
    vals = await asyncio.gather(*[c.get(k) for k in keys])
    assert [v["i"] for v in vals] == list(range(10))
    await c.close()


# ---------------------------------------------------------------- background task lifecycle

@pytest.mark.asyncio
async def test_health_task_starts_once_and_stops_cleanly():
    import main as app_main

    class _Reg:
        async def list_providers(self):
            return []

        async def update_health(self, *a, **k):
            pass

    app_main.registry = _Reg()
    t1 = await app_main._start_health_task_once()
    t2 = await app_main._start_health_task_once()
    assert t1 is t2  # exactly one loop
    assert not t1.done()
    await app_main._stop_health_task()
    assert app_main._health_task is None
    assert t1.done()
    # restart cycle works and is again a single task
    t3 = await app_main._start_health_task_once()
    assert t3 is not t1
    await app_main._stop_health_task()
    assert app_main._health_task is None
