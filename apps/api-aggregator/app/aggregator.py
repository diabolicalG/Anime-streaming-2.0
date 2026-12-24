import asyncio
import json
import time
from datetime import UTC
from typing import Any

from .adapters.base import get_adapter
from .config import (
    AGGREGATOR_ACCEPTABLE_STATUSES,
    AGGREGATOR_DEFAULT_TIMEOUT_MS,
    AGGREGATOR_MAX_CONCURRENT_PROVIDERS,
    AGGREGATOR_MAX_PROVIDERS,
    AGGREGATOR_MAX_TIMEOUT_MS,
    AGGREGATOR_MIN_TIMEOUT_MS,
    AGGREGATOR_PER_PROVIDER_CONCURRENCY,
    AGGREGATOR_REQUEST_DEADLINE_MS,
    RATE_LIMIT_DEFAULT_RPM,
    RATE_LIMIT_PROVIDER_RPM,
)
from .metrics import AGG_REQUESTS, CACHE_HITS, PROVIDER_LATENCY, PROVIDER_REQUESTS
from .registry import Registry
from .security import redact
from .ssrf import validate_url

VALID_STRATEGIES = ("priority", "union", "first-success", "priority-merge", "concurrent", "failover")

# Strategies that run all providers concurrently and merge results.
_MERGE_STRATEGIES = {"priority", "union", "priority-merge", "concurrent"}
# Strategies that stop at the first acceptable result.
_STOP_FIRST_STRATEGIES = {"first-success", "failover"}


def normalize_strategy(strategy: str | None) -> str:
    s = (strategy or "priority").strip().lower()
    if s == "priority-merge":
        return "priority"
    if s not in VALID_STRATEGIES:
        raise ValueError(f"unsupported strategy: {strategy!r}")
    return s


def validate_timeout_ms(value: Any) -> int:
    """Validate and clamp timeoutMs to [min, max]. Raises ValueError if not a positive int."""
    if value is None:
        return AGGREGATOR_DEFAULT_TIMEOUT_MS
    try:
        ms = int(value)
    except (TypeError, ValueError):
        raise ValueError(f"timeoutMs must be a positive integer, got {value!r}")
    if ms <= 0:
        raise ValueError(f"timeoutMs must be a positive integer, got {ms}")
    return max(AGGREGATOR_MIN_TIMEOUT_MS, min(ms, AGGREGATOR_MAX_TIMEOUT_MS))


class ProviderResult:
    """Outcome of a single provider call. Never raises after construction."""

    __slots__ = ("pid", "status", "data", "error", "latency_ms", "cached")

    def __init__(
        self,
        pid: str,
        status: int,
        data: Any = None,
        error: str | None = None,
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
        """HTTP-level success: non-zero status in the 2xx-3xx range, no error."""
        return self.error is None and self.status != 0 and self.status < 400

    def is_acceptable(self, acceptable_statuses: set[int] | None = None) -> bool:
        """A usable result: HTTP success and status in acceptable set, no error."""
        statuses = acceptable_statuses or AGGREGATOR_ACCEPTABLE_STATUSES
        return (
            self.error is None
            and self.status != 0
            and self.status in statuses
        )

    def as_source(self, path: str, fields: list[str]) -> dict[str, Any]:
        return {
            "provider": self.pid,
            "endpoint": path,
            "status": self.status,
            "latencyMs": round(self.latency_ms, 2),
            "fields": fields,
            "error": self.error,
        }


class AggregationEngine:
    def __init__(
        self,
        registry: Registry,
        cache=None,
        rate_limiter=None,
        max_providers: int | None = None,
        max_concurrent_providers: int | None = None,
        per_provider_concurrency: int | None = None,
        acceptable_statuses: set[int] | None = None,
    ):
        self.registry = registry
        self.cache = cache
        self.rate_limiter = rate_limiter
        self.max_providers = max_providers if max_providers is not None else AGGREGATOR_MAX_PROVIDERS
        self.max_concurrent_providers = (
            max_concurrent_providers if max_concurrent_providers is not None else AGGREGATOR_MAX_CONCURRENT_PROVIDERS
        )
        self.per_provider_concurrency = (
            per_provider_concurrency if per_provider_concurrency is not None else AGGREGATOR_PER_PROVIDER_CONCURRENCY
        )
        self.acceptable_statuses = acceptable_statuses if acceptable_statuses is not None else AGGREGATOR_ACCEPTABLE_STATUSES
        # Global semaphore caps the number of providers executed concurrently across all requests.
        self._global_semaphore = asyncio.Semaphore(self.max_concurrent_providers)
        # Per-provider semaphores prevent one provider from exhausting resources.
        self._provider_semaphores: dict[str, asyncio.Semaphore] = {}
        self._semaphore_lock = asyncio.Lock()
        # Adapters created per provider call; tracked so their HTTP clients
        # (esp. CookieSessionAdapter) get closed on shutdown instead of leaked.
        self._active_adapters: set = set()
        self._adapter_cache: dict[str, Any] = {}

    async def _provider_semaphore(self, pid: str) -> asyncio.Semaphore:
        async with self._semaphore_lock:
            if pid not in self._provider_semaphores:
                self._provider_semaphores[pid] = asyncio.Semaphore(self.per_provider_concurrency)
            return self._provider_semaphores[pid]

    async def aggregate(self, req: dict[str, Any]) -> dict[str, Any]:
        strategy = normalize_strategy(req.get("strategy"))
        AGG_REQUESTS.labels(strategy=strategy).inc()

        # Validate timeout with min/max bounds.
        timeout_ms = validate_timeout_ms(req.get("timeoutMs"))

        # Overall request deadline.
        deadline_ms = req.get("deadlineMs") or AGGREGATOR_REQUEST_DEADLINE_MS
        try:
            deadline_ms = int(deadline_ms)
        except (TypeError, ValueError):
            deadline_ms = AGGREGATOR_REQUEST_DEADLINE_MS
        # Clamp to the same bounds as timeoutMs; reject non-positive values.
        if deadline_ms <= 0:
            raise ValueError(f"deadlineMs must be a positive integer, got {deadline_ms}")
        deadline_ms = max(AGGREGATOR_MIN_TIMEOUT_MS, min(deadline_ms, AGGREGATOR_MAX_TIMEOUT_MS))

        provider_ids = req.get("providerIds")
        if not provider_ids:
            providers = await self.registry.list_providers()
            provider_ids = [p["id"] for p in providers if p.get("enabled")]

        # --- Defect 1: deduplicate provider IDs before task creation ---
        seen: set[str] = set()
        deduped_ids: list[str] = []
        for pid in provider_ids:
            if pid not in seen:
                seen.add(pid)
                deduped_ids.append(pid)

        # Cap total providers to prevent unbounded task creation.
        if len(deduped_ids) > self.max_providers:
            deduped_ids = deduped_ids[: self.max_providers]

        records: dict[str, dict[str, Any]] = {}
        for pid in deduped_ids:
            r = await self.registry.get_provider(pid)
            if r:
                records[pid] = r

        # --- Defect 10: capability-based filtering ---
        required_caps = req.get("requiredCapabilities") or []
        required_set = set(required_caps) if required_caps else set()

        selected: list[str] = []
        for pid in deduped_ids:
            if pid not in records or not records[pid].get("enabled"):
                continue
            if required_set:
                caps = set(records[pid].get("capabilities", []))
                if not required_set.issubset(caps):
                    continue
            selected.append(pid)

        # Deterministic execution order: priority ascending, then id ascending.
        selected.sort(key=lambda p: (records[p].get("priority", 99), p))

        # Global concurrency cap: only the first N providers are executed.
        if len(selected) > self.max_concurrent_providers:
            selected = selected[: self.max_concurrent_providers]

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
        method = req.get("method") or "GET"
        headers = req.get("headers") or {}
        body = req.get("body")
        allow_partial = bool(req.get("allowPartial", True))

        async def _run() -> dict[str, Any]:
            if strategy in _STOP_FIRST_STRATEGIES:
                return await self._stop_first(
                    strategy, records, selected, path, params, method, headers, body,
                    timeout_ms, allow_partial,
                )
            return await self._concurrent(
                strategy, records, selected, path, params, method, headers, body,
                timeout_ms, allow_partial,
            )

        try:
            return await asyncio.wait_for(_run(), timeout=deadline_ms / 1000.0)
        except asyncio.TimeoutError:
            return {
                "data": None,
                "sources": [],
                "aggregatedAt": _now(),
                "degraded": True,
                "errors": [{"provider": "", "error": f"overall request deadline exceeded ({deadline_ms}ms)"}],
            }

    # ---------------------------------------------------------------- stop-first strategies

    async def _stop_first(
        self,
        strategy: str,
        records: dict[str, dict[str, Any]],
        selected: list[str],
        path: str,
        params: dict[str, Any],
        method: str,
        headers: dict[str, str],
        body: Any,
        timeout_ms: int,
        allow_partial: bool,
    ) -> dict[str, Any]:
        """first-success or failover: return the first acceptable result.

        - first-success: launch all eligible providers concurrently, return the
          first acceptable result and cancel all remaining work.
        - failover: execute providers sequentially in priority order, stop at
          the first acceptable result.
        """
        attempts: list[ProviderResult] = []
        winner: ProviderResult | None = None

        if strategy == "failover":
            # Sequential: one provider at a time in priority order.
            for pid in selected:
                sem = await self._provider_semaphore(pid)
                async with sem:
                    async with self._global_semaphore:
                        res = await self._call_provider(
                            records[pid], path, params, method, headers, body, timeout_ms
                        )
                attempts.append(res)
                if res.is_acceptable(self.acceptable_statuses) and winner is None:
                    winner = res
                    break
        else:
            # first-success: concurrent fan-out, cancel remaining on first acceptable.
            tasks: dict[str, asyncio.Task] = {}
            for pid in selected:
                async def _guarded_call(pid: str = pid) -> ProviderResult:
                    sem = await self._provider_semaphore(pid)
                    async with sem:
                        async with self._global_semaphore:
                            return await self._call_provider(
                                records[pid], path, params, method, headers, body, timeout_ms
                            )
                tasks[pid] = asyncio.create_task(_guarded_call())

            try:
                for coro in asyncio.as_completed(list(tasks.values())):
                    res = await coro
                    pid = res.pid
                    attempts.append(res)
                    if res.is_acceptable(self.acceptable_statuses) and winner is None:
                        winner = res
                        # Cancel all remaining outstanding tasks.
                        for t in tasks.values():
                            if not t.done():
                                t.cancel()
                        break
            except asyncio.CancelledError:
                for t in tasks.values():
                    if not t.done():
                        t.cancel()
                await asyncio.gather(*tasks.values(), return_exceptions=True)
                raise

            # Collect any results that completed before cancellation took effect.
            for pid, t in tasks.items():
                if pid not in [r.pid for r in attempts] and t.done() and not t.cancelled():
                    try:
                        attempts.append(t.result())
                    except asyncio.CancelledError:
                        attempts.append(ProviderResult(pid, 0, None, "cancelled", 0.0))
                    except Exception as e:  # noqa: BLE001
                        attempts.append(ProviderResult(pid, 0, None, redact(str(e)), 0.0))

            # Ensure all remaining tasks are cancelled and awaited.
            remaining = [t for t in tasks.values() if not t.done()]
            if remaining:
                for t in remaining:
                    t.cancel()
                await asyncio.gather(*remaining, return_exceptions=True)

        errors = [r for r in attempts if not r.ok]
        failed = bool(errors)
        sources = [r.as_source(path, []) for r in attempts]

        if winner is None:
            return {
                "data": None,
                "sources": sources,
                "aggregatedAt": _now(),
                "degraded": True,
                "errors": [{"provider": r.pid, "error": r.error or f"HTTP {r.status}"} for r in errors],
            }

        merged_data, _ = self._merge(strategy, records, {winner.pid: winner}, path, [winner.pid])
        # Include sources inside data only when there are actual merged fields
        # and "sources" isn't already a provider-contributed field.
        if "sources" not in merged_data and any(k != "_sources" for k in merged_data):
            merged_data["sources"] = sources
        return {
            "data": merged_data,
            "sources": sources,
            "aggregatedAt": _now(),
            "degraded": failed,
            "errors": [{"provider": r.pid, "error": r.error or f"HTTP {r.status}"} for r in errors],
        }

    # ---------------------------------------------------------------- concurrent execution

    async def _concurrent(
        self,
        strategy: str,
        records: dict[str, dict[str, Any]],
        selected: list[str],
        path: str,
        params: dict[str, Any],
        method: str,
        headers: dict[str, str],
        body: Any,
        timeout_ms: int,
        allow_partial: bool,
    ) -> dict[str, Any]:
        """Run all selected providers concurrently; preserve every result
        including failures and timeouts. Merge according to strategy."""
        async def _guarded_call(pid: str) -> ProviderResult:
            sem = await self._provider_semaphore(pid)
            async with sem:
                async with self._global_semaphore:
                    return await self._call_provider(
                        records[pid], path, params, method, headers, body, timeout_ms
                    )

        tasks: dict[str, asyncio.Task] = {}
        for pid in selected:
            tasks[pid] = asyncio.create_task(_guarded_call(pid))

        results: dict[str, ProviderResult] = {}
        try:
            raw = await asyncio.gather(*tasks.values(), return_exceptions=True)
            for pid, res in zip(tasks.keys(), raw, strict=True):
                if isinstance(res, BaseException):
                    if isinstance(res, asyncio.CancelledError):
                        results[pid] = ProviderResult(pid, 0, None, "cancelled", 0.0)
                    else:
                        results[pid] = ProviderResult(pid, 0, None, redact(str(res)), 0.0)
                else:
                    results[pid] = res
        except asyncio.CancelledError:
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

        merged_data, src_list = self._merge(strategy, records, results, path, selected)
        # Include sources inside data only when there are actual merged fields
        # and "sources" isn't already a provider-contributed field.
        if "sources" not in merged_data and any(k != "_sources" for k in merged_data):
            merged_data["sources"] = src_list
        degraded = bool(failed_ids)
        return {
            "data": merged_data,
            "sources": src_list,
            "aggregatedAt": _now(),
            "degraded": degraded,
            "errors": [{"provider": r.pid, "error": r.error or f"HTTP {r.status}"} for r in errors],
        }

    # ---------------------------------------------------------------- provider call

    async def _call_provider(
        self,
        record: dict[str, Any],
        path: str,
        params: dict[str, Any],
        method: str,
        headers: dict[str, str],
        body: Any,
        timeout_ms: int,
    ) -> ProviderResult:
        pid = record["id"]
        cb = self.registry.circuit_breakers.get(pid)
        start = time.monotonic()

        # Initialize for the no-cache case to avoid NameError.
        is_leader = True
        ck = None
        config_identity = None

        if cb is not None and not cb.allow_request():
            return ProviderResult(pid, 0, None, f"circuit open: {pid}", 0.0)

        # --- Stage 3: cache eligibility is evaluated BEFORE consuming
        # rate-limit capacity. A valid cache hit never hits the limiter. ---
        if self.cache is not None:
            config_identity = {
                "base_url": record.get("base_url") or record.get("baseUrl"),
                "protocol": record.get("protocol"),
                "config_version": record.get("config", {}).get("version", ""),
            }
            ck = self.cache.key(pid, path, params, config_identity)
            # Dedup: check if an identical request is already in flight.
            inflight = await self.cache.get_inflight(ck)
            if inflight is not None:
                CACHE_HITS.inc()
                return ProviderResult(pid, 200, inflight, None, 0.0, cached=True)
            is_leader = await self.cache.register_inflight(ck)
            cached = await self.cache.get(ck)
            if cached is not None:
                CACHE_HITS.inc()
                await self.cache.complete_inflight(ck, cached)
                return ProviderResult(pid, 200, cached, None, 0.0, cached=True)

        if self.rate_limiter is not None:
            rpm = RATE_LIMIT_PROVIDER_RPM.get(pid, RATE_LIMIT_DEFAULT_RPM)
            if not await self.rate_limiter.allow(pid, rpm):
                if self.cache is not None and is_leader:
                    await self.cache.complete_inflight(ck, None)
                return ProviderResult(pid, 0, None, f"rate limited: {pid}", 0.0)

        secrets: dict[str, str] = {}
        get_secrets = getattr(self.registry, "get_secrets", None)
        if get_secrets is not None:
            try:
                secrets = await get_secrets(pid)
            except Exception:
                secrets = {}
        adapter_record = {**record, "secrets": secrets}
        fingerprint = (
            adapter_record.get("base_url") or adapter_record.get("baseUrl"),
            adapter_record.get("protocol"),
            method,
            timeout_ms,
            tuple(sorted(secrets.items())),
            tuple(sorted((headers or {}).items())),
        )
        cached = self._adapter_cache.get(pid)
        if cached is not None and cached[0] == fingerprint:
            adapter = cached[1]
        else:
            if cached is not None:
                old = cached[1]
                self._active_adapters.discard(old)
                try:
                    await old.aclose()
                except Exception:
                    pass
            adapter = get_adapter(adapter_record, timeout_ms=timeout_ms)
            self._adapter_cache[pid] = (fingerprint, adapter)
            self._active_adapters.add(adapter)

        try:
            # SSRF: validate the full outbound URL before connecting.
            base_url = (adapter_record.get("base_url") or adapter_record.get("baseUrl") or "").rstrip("/")
            full_url = base_url + (path or "/")
            try:
                validate_url(full_url, trusted_internal=True)
            except ValueError as ve:
                latency = (time.monotonic() - start) * 1000.0
                if cb is not None:
                    cb.record_failure(status=None)
                await self.registry.update_health(
                    pid, "unhealthy", latency_ms=latency, error=f"SSRF-blocked: {ve}"
                )
                PROVIDER_REQUESTS.labels(provider=pid, status="error").inc()
                return ProviderResult(pid, 0, None, f"SSRF-blocked: {ve}", latency)

            raw = await asyncio.wait_for(
                adapter.fetch(path, params=params, method=method, headers=headers, body=body),
                timeout=timeout_ms / 1000.0,
            )
            latency = (time.monotonic() - start) * 1000.0
            status = raw.get("status", 200) if isinstance(raw, dict) else 200
            normalized = adapter.normalize(raw)
            ok = status < 400 and status != 0
            if cb is not None:
                if ok:
                    cb.record_success()
                else:
                    cb.record_failure(status=status)
            await self.registry.update_health(
                pid,
                "healthy" if ok else "unhealthy",
                latency_ms=latency,
                error=None if ok else f"HTTP {status}",
            )
            PROVIDER_REQUESTS.labels(provider=pid, status="success" if ok else "error").inc()
            PROVIDER_LATENCY.labels(provider=pid).observe(latency)
            if self.cache is not None and ok and is_leader:
                ck_set = self.cache.key(pid, path, params, config_identity)
                payload = normalized if not isinstance(normalized, (str, bytes)) else {"value": normalized}
                await self.cache.set(ck_set, payload)
                await self.cache.complete_inflight(ck_set, payload)
            elif self.cache is not None and is_leader:
                await self.cache.complete_inflight(ck, None)
            return ProviderResult(pid, status, normalized, None if ok else f"HTTP {status}", latency)
        except asyncio.CancelledError:
            if self.cache is not None and is_leader:
                await self.cache.complete_inflight(ck, None)
            raise
        except TimeoutError:
            latency = (time.monotonic() - start) * 1000.0
            if cb is not None:
                cb.record_failure(status=None)
            await self.registry.update_health(
                pid, "unhealthy", latency_ms=latency, error=f"timeout after {timeout_ms}ms"
            )
            PROVIDER_REQUESTS.labels(provider=pid, status="error").inc()
            if self.cache is not None and is_leader:
                await self.cache.complete_inflight(ck, None)
            return ProviderResult(pid, 0, None, f"timeout after {timeout_ms}ms", latency)
        except Exception as e:  # noqa: BLE001
            latency = (time.monotonic() - start) * 1000.0
            if cb is not None:
                cb.record_failure(status=status if "status" in locals() else None)
            await self.registry.update_health(
                pid, "unhealthy", latency_ms=latency, error=redact(str(e))
            )
            PROVIDER_REQUESTS.labels(provider=pid, status="error").inc()
            if self.cache is not None and is_leader:
                await self.cache.complete_inflight(ck, None)
            return ProviderResult(pid, 0, None, redact(str(e)), latency)

    async def close_adapters(self):
        """Close every adapter's HTTP client and release resources."""
        for adapter in list(self._active_adapters):
            try:
                await adapter.aclose()
            except Exception:
                pass
        self._active_adapters.clear()
        self._adapter_cache.clear()

    async def invalidate_provider_cache(self, pid: str):
        """Invalidate all cached entries for a provider.

        Called when provider configuration changes so stale results are not
        served under the new configuration identity.
        """
        if self.cache is not None:
            await self.cache.invalidate_provider(pid)

    async def invalidate_provider(self, pid: str):
        """Full invalidation for a provider: adapter instances + cache.

        Called by the registry when provider configuration changes so that
        stale adapters (pointing at old base_url/protocol) and cached data
        are evicted before the next execution.
        """
        # Evict cached adapter for this provider and close its HTTP client.
        cached = self._adapter_cache.pop(pid, None)
        if cached is not None:
            adapter = cached[1]
            self._active_adapters.discard(adapter)
            try:
                await adapter.aclose()
            except Exception:
                pass
        await self.invalidate_provider_cache(pid)

    # ---------------------------------------------------------------- merge

    def _merge(
        self,
        strategy: str,
        records: dict[str, dict[str, Any]],
        results: dict[str, ProviderResult],
        path: str,
        selected: list[str],
    ) -> tuple:
        ok_results = [r for r in results.values() if r.ok]
        ordered = sorted(ok_results, key=lambda r: (records[r.pid].get("priority", 99), r.pid))
        fields: dict[str, list[tuple]] = {}
        for r in ordered:
            data = r.data
            if not isinstance(data, dict):
                data = {"value": data} if data is not None else {}
            for k, v in data.items():
                fields.setdefault(k, []).append((r.pid, v))

        merged: dict[str, Any] = {}
        field_sources: dict[str, str] = {}
        field_alternatives: dict[str, list[dict[str, Any]]] = {}
        src_fields: dict[str, list[str]] = {r.pid: [] for r in results.values()}

        for k, contributions in fields.items():
            winner_pid, winner_value = contributions[0]
            field_sources[k] = winner_pid
            alts = [
                {"provider": pid, "value": v}
                for pid, v in contributions[1:]
            ]
            if alts:
                field_alternatives[k] = alts

            if strategy == "priority" or strategy == "failover":
                merged[k] = winner_value
            elif strategy in ("union", "concurrent"):
                merged[k] = self._union_merge([v for _, v in contributions])
            elif strategy == "first-success":
                merged[k] = winner_value
            if alts:
                field_alternatives[k] = alts
            for pid, _ in contributions:
                src_fields[pid].append(k)

        sources = []
        for r in results.values():
            sources.append(r.as_source(path, sorted(src_fields.get(r.pid, []))))

        provenance: dict[str, Any] = {}
        for k in merged:
            entry: dict[str, Any] = {"provider": field_sources.get(k)}
            if k in field_alternatives:
                entry["alternatives"] = field_alternatives[k]
            provenance[k] = entry
        merged["_sources"] = provenance
        return merged, sources

    @staticmethod
    def _union_merge(values: list[Any]) -> Any:
        if not values:
            return None
        if all(isinstance(v, list) for v in values):
            merged: list[Any] = []
            seen: set = set()
            for v in values:
                for item in v:
                    key = _dedup_key(item)
                    if key not in seen:
                        seen.add(key)
                        merged.append(item)
            return merged
        if all(isinstance(v, dict) for v in values):
            merged: dict[str, Any] = {}
            for v in values:
                for k, item in v.items():
                    if k in merged and isinstance(merged[k], dict) and isinstance(item, dict):
                        merged[k] = AggregationEngine._union_merge([merged[k], item])
                    elif k not in merged:
                        merged[k] = item
            return merged
        return values[0]


def _dedup_key(value: Any) -> Any:
    if isinstance(value, dict):
        return ("dict", tuple(sorted((k, _dedup_key(v)) for k, v in value.items())))
    if isinstance(value, list):
        return ("list", tuple(_dedup_key(v) for v in value))
    return value


def _now() -> str:
    from datetime import datetime

    return datetime.now(UTC).isoformat()
