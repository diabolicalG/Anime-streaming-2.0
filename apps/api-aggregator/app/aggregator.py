import asyncio
import time
from typing import Any, Dict, List, Optional
from .adapters.base import get_adapter
from .registry import Registry
from .security import redact
from .metrics import PROVIDER_REQUESTS, PROVIDER_LATENCY, AGG_REQUESTS, CACHE_HITS

VALID_STRATEGIES = ("priority", "union", "first-success", "priority-merge")
DEFAULT_TIMEOUT_MS = 5000


def normalize_strategy(strategy: Optional[str]) -> str:
    s = (strategy or "priority").strip().lower()
    if s == "priority-merge":
        return "priority"
    if s not in VALID_STRATEGIES:
        raise ValueError(f"unsupported strategy: {strategy!r}")
    return s


class ProviderResult:
    """Outcome of a single provider call. Never raises after construction."""

    __slots__ = ("pid", "status", "data", "error", "latency_ms", "cached")

    def __init__(
        self,
        pid: str,
        status: int,
        data: Any = None,
        error: Optional[str] = None,
        latency_ms: float = 0.0,
        cached: bool = False,
    ):
        self.pid = pid
        self.status = status
        self.data = data
        self.error = error
        self.latency_ms = latency_ms
        self.cached = cached

    @property
    def ok(self) -> bool:
        return self.error is None and self.status != 0 and self.status < 400

    def as_source(self, path: str, fields: List[str]) -> Dict[str, Any]:
        return {
            "provider": self.pid,
            "endpoint": path,
            "status": self.status,
            "latencyMs": round(self.latency_ms, 2),
            "fields": fields,
            "error": self.error,
        }


class AggregationEngine:
    def __init__(self, registry: Registry, cache=None, rate_limiter=None):
        self.registry = registry
        self.cache = cache
        self.rate_limiter = rate_limiter
        # Adapters created per provider call; tracked so their HTTP clients
        # (esp. CookieSessionAdapter) get closed on shutdown instead of leaked.
        self._active_adapters: set = set()
        self._adapter_cache: Dict[str, Any] = {}

    async def aggregate(self, req: Dict[str, Any]) -> Dict[str, Any]:
        strategy = normalize_strategy(req.get("strategy"))
        AGG_REQUESTS.labels(strategy=strategy).inc()

        provider_ids = req.get("providerIds")
        if not provider_ids:
            providers = await self.registry.list_providers()
            provider_ids = [p["id"] for p in providers if p.get("enabled")]
        records: Dict[str, Dict[str, Any]] = {}
        for pid in provider_ids:
            r = await self.registry.get_provider(pid)
            if r:
                records[pid] = r
        # Deterministic execution order: priority ascending, then id ascending.
        selected = sorted(
            (pid for pid in provider_ids if pid in records and records[pid].get("enabled")),
            key=lambda p: (records[p].get("priority", 99), p),
        )
        if not selected:
            return {
                "data": None,
                "sources": [],
                "aggregatedAt": _now(),
                "degraded": False,
                "errors": [{"provider": "", "error": "no providers selected"}],
            }

        path = req.get("path") or "/"
        params = req.get("params") or {}
        allow_partial = bool(req.get("allowPartial", True))
        timeout_ms = req.get("timeoutMs") or DEFAULT_TIMEOUT_MS
        failover = bool(req.get("failover"))

        if failover:
            return await self._failover(
                strategy, records, selected, path, params, timeout_ms, allow_partial
            )
        return await self._concurrent(
            strategy, records, selected, path, params, timeout_ms, allow_partial
        )

    # ---------------------------------------------------------------- concurrent

    async def _concurrent(
        self,
        strategy: str,
        records: Dict[str, Dict[str, Any]],
        selected: List[str],
        path: str,
        params: Dict[str, Any],
        timeout_ms: int,
        allow_partial: bool,
    ) -> Dict[str, Any]:
        tasks: Dict[str, asyncio.Task] = {}
        for pid in selected:
            tasks[pid] = asyncio.create_task(
                self._call_provider(records[pid], path, params, timeout_ms)
            )

        results: Dict[str, ProviderResult] = {}
        try:
            # Provider failures are converted to ProviderResult inside
            # _call_provider; a monkeypatched/test double may still raise,
            # so gather with return_exceptions and normalize below.
            raw = await asyncio.gather(*tasks.values(), return_exceptions=True)
            for pid, res in zip(tasks.keys(), raw):
                if isinstance(res, BaseException):
                    results[pid] = ProviderResult(
                        pid, 0, None, redact(str(res)) if not isinstance(res, asyncio.CancelledError) else "cancelled", 0.0
                    )
                else:
                    results[pid] = res
        except asyncio.CancelledError:
            # Cancel and drain any still-running provider calls so nothing
            # leaks after this request is gone.
            for t in tasks.values():
                if not t.done():
                    t.cancel()
            await asyncio.gather(*tasks.values(), return_exceptions=True)
            raise

        errors = [r for r in results.values() if not r.ok]
        failed_ids = {r.pid for r in errors}

        if not allow_partial and failed_ids:
            return {
                "data": None,
                "sources": [r.as_source(path, []) for r in results.values()],
                "aggregatedAt": _now(),
                "degraded": True,
                "errors": [{"provider": r.pid, "error": r.error or f"HTTP {r.status}"} for r in errors],
            }

        merged_data, sources = self._merge(
            strategy, records, results, path, selected
        )
        degraded = bool(failed_ids)
        return {
            "data": merged_data,
            "sources": sources,
            "aggregatedAt": _now(),
            "degraded": degraded,
            "errors": [{"provider": r.pid, "error": r.error or f"HTTP {r.status}"} for r in errors],
        }

    # ---------------------------------------------------------------- sequential failover

    async def _failover(
        self,
        strategy: str,
        records: Dict[str, Dict[str, Any]],
        selected: List[str],
        path: str,
        params: Dict[str, Any],
        timeout_ms: int,
        allow_partial: bool,
    ) -> Dict[str, Any]:
        """Try providers one at a time in route-priority order; stop at the
        first successful response. Distinct from concurrent fan-out."""
        attempts: List[ProviderResult] = []
        winner: Optional[ProviderResult] = None
        for pid in selected:
            res = await self._call_provider(records[pid], path, params, timeout_ms)
            attempts.append(res)
            if res.ok and winner is None:
                winner = res
                break

        errors = [r for r in attempts if not r.ok]
        failed = bool(errors)
        sources = [r.as_source(path, []) for r in attempts]

        if winner is None:
            if not allow_partial:
                return {
                    "data": None,
                    "sources": sources,
                    "aggregatedAt": _now(),
                    "degraded": True,
                    "errors": [{"provider": r.pid, "error": r.error or f"HTTP {r.status}"} for r in errors],
                }
            return {
                "data": None,
                "sources": sources,
                "aggregatedAt": _now(),
                "degraded": True,
                "errors": [{"provider": r.pid, "error": r.error or f"HTTP {r.status}"} for r in errors],
            }

        merged_data, _ = self._merge(strategy, records, {winner.pid: winner}, path, [winner.pid])
        return {
            "data": merged_data,
            "sources": sources,
            "aggregatedAt": _now(),
            "degraded": failed,
            "errors": [{"provider": r.pid, "error": r.error or f"HTTP {r.status}"} for r in errors],
        }

    # ---------------------------------------------------------------- provider call

    async def _call_provider(
        self,
        record: Dict[str, Any],
        path: str,
        params: Dict[str, Any],
        timeout_ms: int,
    ) -> ProviderResult:
        pid = record["id"]
        cb = self.registry.circuit_breakers.get(pid)
        start = time.monotonic()

        if cb is not None and not cb.allow_request():
            return ProviderResult(pid, 0, None, f"circuit open: {pid}", 0.0)

        if self.rate_limiter is not None:
            if not await self.rate_limiter.allow(pid, 60):
                return ProviderResult(pid, 0, None, f"rate limited: {pid}", 0.0)

        if self.cache is not None:
            ck = self.cache.key(pid, path, params)
            cached = await self.cache.get(ck)
            if cached is not None:
                CACHE_HITS.inc()
                return ProviderResult(pid, 200, cached, None, 0.0, cached=True)

        secrets: Dict[str, str] = {}
        get_secrets = getattr(self.registry, "get_secrets", None)
        if get_secrets is not None:
            try:
                secrets = await get_secrets(pid)
            except Exception:
                secrets = {}
        adapter_record = {**record, "secrets": secrets}
        adapter = self._adapter_cache.get(pid)
        if adapter is None:
            adapter = get_adapter(adapter_record, timeout_ms=timeout_ms)
            self._adapter_cache[pid] = adapter
            self._active_adapters.add(adapter)

        try:
            raw = await adapter.fetch(path, params=params)
            latency = (time.monotonic() - start) * 1000.0
            status = raw.get("status", 200) if isinstance(raw, dict) else 200
            normalized = adapter.normalize(raw)
            ok = status < 400 and status != 0
            if cb is not None:
                if ok:
                    cb.record_success()
                else:
                    cb.record_failure()
            await self.registry.update_health(
                pid,
                "healthy" if ok else "unhealthy",
                latency_ms=latency,
                error=None if ok else f"HTTP {status}",
            )
            PROVIDER_REQUESTS.labels(provider=pid, status="success" if ok else "error").inc()
            PROVIDER_LATENCY.labels(provider=pid).observe(latency)
            if self.cache is not None and ok:
                ck = self.cache.key(pid, path, params)
                payload = normalized if not isinstance(normalized, (str, bytes)) else {"value": normalized}
                await self.cache.set(ck, payload)
            return ProviderResult(pid, status, normalized, None if ok else f"HTTP {status}", latency)
        except asyncio.CancelledError:
            raise
        except Exception as e:  # connection failure, timeout, malformed response
            latency = (time.monotonic() - start) * 1000.0
            if cb is not None:
                cb.record_failure()
            await self.registry.update_health(
                pid, "unhealthy", latency_ms=latency, error=redact(str(e))
            )
            PROVIDER_REQUESTS.labels(provider=pid, status="error").inc()
            return ProviderResult(pid, 0, None, redact(str(e)), latency)

    async def close_adapters(self):
        """Close every adapter's HTTP client and release resources.

        Called on application shutdown so persistent clients (e.g.
        CookieSessionAdapter) do not leak sockets.
        """
        for adapter in list(self._active_adapters):
            try:
                await adapter.aclose()
            except Exception:
                pass
        self._active_adapters.clear()
        self._adapter_cache.clear()

    # ---------------------------------------------------------------- merge

    def _merge(
        self,
        strategy: str,
        records: Dict[str, Dict[str, Any]],
        results: Dict[str, ProviderResult],
        path: str,
        selected: List[str],
    ) -> tuple:
        ok_results = [r for r in results.values() if r.ok]
        # Stable, deterministic provider precedence: priority ascending, then id.
        ordered = sorted(ok_results, key=lambda r: (records[r.pid].get("priority", 99), r.pid))
        fields: Dict[str, List[tuple]] = {}  # field -> [(pid, value)]
        for r in ordered:
            data = r.data
            if not isinstance(data, dict):
                data = {"value": data} if data is not None else {}
            for k, v in data.items():
                fields.setdefault(k, []).append((r.pid, v))

        merged: Dict[str, Any] = {}
        field_sources: Dict[str, str] = {}
        field_alternatives: Dict[str, List[Dict[str, Any]]] = {}
        src_fields: Dict[str, List[str]] = {r.pid: [] for r in results.values()}

        for k, contributions in fields.items():
            winner_pid, winner_value = contributions[0]
            field_sources[k] = winner_pid
            alts = [
                {"provider": pid, "value": v}
                for pid, v in contributions[1:]
            ]
            if alts:
                field_alternatives[k] = alts

            if strategy == "priority":
                merged[k] = winner_value
            elif strategy == "union":
                merged[k] = self._union_merge([v for _, v in contributions])
            elif strategy == "first-success":
                merged[k] = winner_value
            if alts:
                field_alternatives[k] = alts
            # every provider that returned the field is listed as a source
            # contributor; the winner's value is what is reported.
            for pid, _ in contributions:
                src_fields[pid].append(k)

        sources = []
        for r in results.values():
            sources.append(
                r.as_source(path, sorted(src_fields.get(r.pid, [])))
            )

        provenance: Dict[str, Any] = {}
        for k in merged:
            entry: Dict[str, Any] = {"provider": field_sources.get(k)}
            if k in field_alternatives:
                entry["alternatives"] = field_alternatives[k]
            provenance[k] = entry
        merged["_sources"] = provenance
        return merged, sources

    @staticmethod
    def _union_merge(values: List[Any]) -> Any:
        """Stable collection merge with deduplication.

        Lists are concatenated in contribution order with duplicates removed
        (first occurrence wins; dicts compared by sorted JSON form). Scalars
        keep the first-seen value. Nested dicts merge recursively.
        """
        if not values:
            return None
        if all(isinstance(v, list) for v in values):
            merged: List[Any] = []
            seen: set = set()
            for v in values:
                for item in v:
                    key = _dedup_key(item)
                    if key not in seen:
                        seen.add(key)
                        merged.append(item)
            return merged
        if all(isinstance(v, dict) for v in values):
            merged: Dict[str, Any] = {}
            for v in values:
                for k, item in v.items():
                    if k in merged and isinstance(merged[k], dict) and isinstance(item, dict):
                        merged[k] = AggregationEngine._union_merge([merged[k], item])
                    elif k not in merged:
                        merged[k] = item
                    # conflicting scalar: first-seen wins
            return merged
        # scalars / mixed: first-seen wins
        return values[0]


def _dedup_key(value: Any) -> Any:
    if isinstance(value, dict):
        return ("dict", tuple(sorted((k, _dedup_key(v)) for k, v in value.items())))
    if isinstance(value, list):
        return ("list", tuple(_dedup_key(v) for v in value))
    return value


def _now() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat()
