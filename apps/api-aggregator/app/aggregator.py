import asyncio
import time
from typing import Any, Dict, List, Optional
from .adapters.base import get_adapter
from .registry import Registry
from .metrics import PROVIDER_REQUESTS, PROVIDER_LATENCY, AGG_REQUESTS, CACHE_HITS


class AggregationEngine:
    def __init__(self, registry: Registry, cache=None, rate_limiter=None):
        self.registry = registry
        self.cache = cache
        self.rate_limiter = rate_limiter

    async def aggregate(self, req: dict) -> dict:
        AGG_REQUESTS.labels(strategy=req.get("strategy", "priority-merge")).inc()
        provider_ids = req.get("providerIds")
        if not provider_ids:
            providers = await self.registry.list_providers()
            provider_ids = [p["id"] for p in providers if p.get("enabled")]
        # fetch provider records
        records = {}
        for pid in provider_ids:
            r = await self.registry.get_provider(pid)
            if r:
                records[pid] = r
        # filter enabled
        selected = [pid for pid in provider_ids if pid in records and records[pid].get("enabled")]

        path = req.get("path") or "/"
        params = req.get("params") or {}
        strategy = req.get("strategy", "priority-merge")
        allow_partial = req.get("allowPartial", True)
        timeout_ms = req.get("timeoutMs") or 5000

        # fan-out
        tasks = {}
        for pid in selected:
            tasks[pid] = asyncio.create_task(self._call_provider(records[pid], path, params, timeout_ms))

        results = {}
        errors = []
        for pid, t in tasks.items():
            try:
                res = await t
                results[pid] = res
            except Exception as e:
                errors.append({"provider": pid, "error": str(e)})
                results[pid] = {"status": 0, "error": str(e)}

        # merge
        merged_data, sources, degraded = self._merge(strategy, records, results, errors, selected)

        # if not allow_partial and any failure -> error
        if not allow_partial and errors:
            return {"data": None, "sources": sources, "aggregatedAt": _now(), "degraded": True, "errors": errors}

        any_failed = len(errors) > 0 or any(r.get("status", 0) >= 400 or r.get("error") for r in results.values())
        degraded = degraded or (len(errors) > 0)

        return {
            "data": merged_data,
            "sources": sources,
            "aggregatedAt": _now(),
            "degraded": degraded,
            "errors": errors,
        }

    async def _call_provider(self, record, path, params, timeout_ms):
        pid = record["id"]
        cb = self.registry.circuit_breakers.get(pid)
        if cb and not cb.allow_request():
            raise RuntimeError(f"circuit open for {pid}")
        # rate limit
        if self.rate_limiter:
            rpm = 60
            ok = await self.rate_limiter.allow(pid, rpm)
            if not ok:
                raise RuntimeError(f"rate limited {pid}")
        # cache check
        if self.cache:
            ck = self.cache.key(pid, path, params)
            cached = await self.cache.get(ck)
            if cached is not None:
                CACHE_HITS.inc()
                return {"status": 200, "data": cached, "cached": True, "latencyMs": 0}
        # inject decrypted secrets for adapter auth (never returned to callers)
        secrets = {}
        get_secrets = getattr(self.registry, "get_secrets", None)
        if get_secrets is not None:
            try:
                secrets = await get_secrets(pid)
            except Exception:
                secrets = {}
        adapter_record = {**record, "secrets": secrets}
        adapter = get_adapter(adapter_record, timeout_ms=timeout_ms)
        # health path? use provided path
        start = time.monotonic()
        try:
            raw = await adapter.fetch(path, params=params)
            latency = (time.monotonic() - start) * 1000
            status = raw.get("status", 200) if isinstance(raw, dict) else 200
            normalized = adapter.normalize(raw)
            # update health
            await self.registry.update_health(pid, "healthy" if status < 400 else "unhealthy", latency_ms=latency)
            PROVIDER_REQUESTS.labels(provider=pid, status="success" if status < 400 else "error").inc()
            PROVIDER_LATENCY.labels(provider=pid).observe(latency)
            # cache
            if self.cache and status < 400:
                ck = self.cache.key(pid, path, params)
                await self.cache.set(ck, normalized if not isinstance(normalized, (str, bytes)) else {"value": normalized})
            if cb:
                if status < 400:
                    cb.record_success()
                else:
                    cb.record_failure()
            return {"status": status, "data": normalized, "latencyMs": latency}
        except Exception as e:
            latency = (time.monotonic() - start) * 1000
            await self.registry.update_health(pid, "unhealthy", latency_ms=latency)
            PROVIDER_REQUESTS.labels(provider=pid, status="error").inc()
            if cb:
                cb.record_failure()
            raise

    def _merge(self, strategy, records, results, errors, selected):
        sources = []
        merged = {}
        field_sources = {}
        failed_ids = set(e.get("provider") for e in errors)
        # also treat status>=400 as failed
        for pid in selected:
            r = results.get(pid, {})
            status = r.get("status", 0)
            latency = r.get("latencyMs", 0)
            ok = (r.get("error") is None) and status < 400 and status != 0
            src = {"provider": pid, "endpoint": None, "status": status, "latencyMs": latency, "fields": []}
            sources.append(src)
            if not ok:
                continue
            data = r.get("data")
            # normalize to dict
            if not isinstance(data, dict):
                data = {"value": data} if data is not None else {}
            if strategy == "first-success":
                # return first by priority
                pass
            # collect fields
            for k, v in (data or {}).items():
                if k not in merged:
                    merged[k] = v
                    field_sources[k] = pid
                    src["fields"].append(k)
                else:
                    # conflict: keep based on priority
                    if strategy == "priority-merge":
                        old_pid = field_sources.get(k)
                        old_prio = records[old_pid]["priority"] if old_pid in records else 99
                        new_prio = records[pid]["priority"] if pid in records else 99
                        if new_prio < old_prio:
                            # preserve alternative
                            merged.setdefault("_sources", {}).setdefault(k, {}).setdefault("alternatives", []).append({"provider": old_pid, "value": merged[k]})
                            merged[k] = v
                            field_sources[k] = pid
                            src["fields"].append(k)
                    # union: keep first, record alternative
                    elif strategy == "union":
                        merged.setdefault("_sources", {}).setdefault(k, {}).setdefault("alternatives", []).append({"provider": pid, "value": v})
            # first-success handling done post-loop
        if strategy == "first-success":
            # pick highest priority successful
            successful = [pid for pid in selected if pid not in failed_ids and results.get(pid, {}).get("error") is None and results.get(pid, {}).get("status", 0) < 400]
            # sort by priority
            successful.sort(key=lambda p: records[p]["priority"] if p in records else 99)
            if successful:
                pid = successful[0]
                r = results[pid]
                data = r.get("data")
                if not isinstance(data, dict):
                    data = {"value": data} if data is not None else {}
                merged = dict(data or {})
                # sources: mark only this one as used
                for s in sources:
                    if s["provider"] != pid:
                        s["fields"] = []
        # attach source attribution per field
        merged.setdefault("_sources", {})
        for k in list(merged.keys()):
            if k == "_sources":
                continue
            if k not in merged["_sources"]:
                merged["_sources"][k] = {"provider": field_sources.get(k)}
        degraded = len(failed_ids) > 0 or any(results.get(pid, {}).get("error") for pid in selected) or any((results.get(pid, {}).get("status", 0) or 0) >= 400 for pid in selected)
        return merged, sources, degraded


def _now():
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).isoformat()
