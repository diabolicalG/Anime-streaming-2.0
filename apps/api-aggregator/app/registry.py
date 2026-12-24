import uuid
from datetime import datetime, UTC

from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert

from . import db
from .circuit_breaker import CircuitBreaker
from .config import CIRCUIT_COOLDOWN_SECONDS, CIRCUIT_FAILURE_THRESHOLD
from .models import Provider, ProviderSecret, AuditLog, Endpoint
from .security import decrypt_secret, encrypt_secret

# ---------------------------------------------------------------------------
# Audit logging
# ---------------------------------------------------------------------------


async def _audit(session, action: str, actor: str | None, detail: dict):
    """Append an audit record for sensitive administrative operations.

    Never writes secret values into the detail payload.
    """
    session.add(AuditLog(action=action, actor=actor, detail=detail or {}))


# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------


class Registry:
    def __init__(self):
        self.circuit_breakers: dict = {}
        # Callback invoked when a provider's configuration changes so the
        # AggregationEngine can evict stale adapter instances and cached data.
        self.on_config_change = None

    # -- helpers -----------------------------------------------------------

    def _cb(self, pid: str, threshold: int = None, cooldown: int = None) -> CircuitBreaker:
        if pid not in self.circuit_breakers:
            self.circuit_breakers[pid] = CircuitBreaker(
                failure_threshold=threshold if threshold is not None else CIRCUIT_FAILURE_THRESHOLD,
                cooldown_seconds=cooldown if cooldown is not None else CIRCUIT_COOLDOWN_SECONDS,
            )
        return self.circuit_breakers[pid]

    def _to_record(self, r: Provider):
        cb = self._cb(r.id)
        # Rehydrate a fresh breaker from persisted state (restart recovery):
        # only when the live counter is pristine, so live mutations win.
        if cb.consecutive_failures == 0:
            if r.consecutive_failures:
                cb.consecutive_failures = r.consecutive_failures
            if r.circuit_state == "open" and r.circuit_opened_at is not None and cb.state == "closed":
                import calendar
                import time as _time

                wall = calendar.timegm(r.circuit_opened_at.timetuple())
                elapsed = _time.time() - wall
                if elapsed < cb.cooldown_seconds:
                    cb.state = "open"
                    cb.opened_at = _time.monotonic() - elapsed
                    cb.opened_at_wall = wall
        return {
            "id": r.id,
            "name": r.name,
            "protocol": r.protocol,
            "base_url": r.base_url,
            "baseUrl": r.base_url,
            "auth_type": r.auth_type,
            "authType": r.auth_type,
            "capabilities": r.capabilities or [],
            "priority": r.priority,
            "enabled": r.enabled,
            "health_status": r.health_status,
            "health": {"status": r.health_status, "lastChecked": r.last_checked.isoformat() if r.last_checked else None, "latencyMs": r.latency_ms, "consecutiveFailures": r.consecutive_failures or 0},
            "circuit_state": r.circuit_state,
            "circuitBreaker": {"state": r.circuit_state or "closed"},
            "config": r.config or {},
        }

    # -- provider CRUD -----------------------------------------------------

    async def list_providers(self):
        async with db.SessionLocal() as s:
            res = await s.execute(select(Provider))
            rows = res.scalars().all()
            return [self._to_record(r) for r in rows]

    async def get_provider(self, pid: str):
        async with db.SessionLocal() as s:
            r = await s.get(Provider, pid)
            if not r:
                return None
            return self._to_record(r)

    async def create_provider(self, data: dict, actor: str | None = None):
        async with db.SessionLocal() as s:
            p = Provider(
                id=data["id"],
                name=data["name"],
                protocol=data.get("protocol", "rest"),
                base_url=data["baseUrl"],
                auth_type=data.get("authType", "none"),
                capabilities=data.get("capabilities", []),
                priority=data.get("priority", 5),
                enabled=data.get("enabled", True),
                config=data.get("config", {}),
            )
            s.add(p)
            await _audit(
                s,
                "provider.create",
                actor,
                {"providerId": p.id, "name": p.name, "protocol": p.protocol, "baseUrl": p.base_url},
            )
            await s.commit()
            await s.refresh(p)
            rec = self._to_record(p)
            if self.on_config_change is not None:
                try:
                    await self.on_config_change(p.id, rec)
                except Exception:
                    pass
            return rec

    async def update_provider(self, pid: str, data: dict, actor: str | None = None):
        async with db.SessionLocal() as s:
            p = await s.get(Provider, pid)
            if not p:
                return None
            changed_fields = []
            for k, v in data.items():
                if v is None:
                    continue
                if k == "name" and p.name != v:
                    p.name = v
                    changed_fields.append("name")
                elif k == "protocol" and p.protocol != v:
                    p.protocol = v
                    changed_fields.append("protocol")
                elif k == "baseUrl" and p.base_url != v:
                    p.base_url = v
                    changed_fields.append("baseUrl")
                elif k == "authType" and p.auth_type != v:
                    p.auth_type = v
                    changed_fields.append("authType")
                elif k == "capabilities" and p.capabilities != v:
                    p.capabilities = v
                    changed_fields.append("capabilities")
                elif k == "priority" and p.priority != v:
                    p.priority = v
                    changed_fields.append("priority")
                elif k == "enabled" and p.enabled != v:
                    p.enabled = v
                    changed_fields.append("enabled")
                elif k == "config" and p.config != v:
                    p.config = v
                    changed_fields.append("config")
            if not changed_fields:
                await s.commit()
                return self._to_record(p)
            await _audit(
                s,
                "provider.update",
                actor,
                {"providerId": pid, "changedFields": changed_fields},
            )
            await s.commit()
            await s.refresh(p)
            rec = self._to_record(p)
            # Config change: notify engine to evict adapters/cache.
            if self.on_config_change is not None and any(
                f in changed_fields for f in ("baseUrl", "protocol", "authType", "config")
            ):
                try:
                    await self.on_config_change(pid, rec)
                except Exception:
                    pass
            return rec

    async def delete_provider(self, pid: str, actor: str | None = None):
        """Delete a provider; FK ON DELETE CASCADE removes its credentials.

        The circuit breaker is also cleared so no stale breaker state remains.
        """
        async with db.SessionLocal() as s:
            p = await s.get(Provider, pid)
            if not p:
                return False
            await _audit(
                s,
                "provider.delete",
                actor,
                {"providerId": pid, "name": p.name},
            )
            s.delete(p)
            await s.commit()
        self.circuit_breakers.pop(pid, None)
        if self.on_config_change is not None:
            try:
                await self.on_config_change(pid, None)
            except Exception:
                pass
        return True

    # -- secrets -----------------------------------------------------------

    async def store_secret(self, provider_id: str, key_name: str, value: str, actor: str | None = None):
        """Atomically upsert a provider secret.

        Uses PostgreSQL ON CONFLICT so concurrent writers cannot create
        duplicate (provider_id, key_name) rows; the unique constraint is the
        backstop.
        """
        encrypted = encrypt_secret(value)
        async with db.SessionLocal() as s:
            # Verify provider exists first (FK will also reject orphans).
            exists = await s.scalar(select(Provider.id).where(Provider.id == provider_id))
            if not exists:
                raise ValueError(f"provider {provider_id!r} does not exist")
            stmt = (
                pg_insert(ProviderSecret)
                .values(
                    id=str(uuid.uuid4()),
                    provider_id=provider_id,
                    key_name=key_name,
                    encrypted_value=encrypted,
                    created_at=datetime.now(UTC),
                    updated_at=datetime.now(UTC),
                )
                .on_conflict_do_update(
                    constraint="uq_provider_secrets_provider_key",
                    set_={
                        "encrypted_value": encrypted,
                        "updated_at": datetime.now(UTC),
                    },
                )
            )
            await s.execute(stmt)
            await _audit(
                s,
                "secret.store",
                actor,
                {"providerId": provider_id, "keyName": key_name},
            )
            await s.commit()

    async def get_secret(self, provider_id: str, key_name: str) -> str | None:
        """Return decrypted secret value.

        Handles missing, duplicate, and invalid records safely:
        - Missing → None (no error surfaced to caller beyond absence).
        - Duplicate (should not exist due to unique constraint) → returns
          the most recently updated one and logs a warning.
        - Invalid ciphertext → raises ValueError with a safe message (no
          secret value exposed).
        """
        async with db.SessionLocal() as s:
            res = await s.execute(
                select(ProviderSecret)
                .where(ProviderSecret.provider_id == provider_id, ProviderSecret.key_name == key_name)
                .order_by(ProviderSecret.updated_at.desc())
            )
            rows = res.scalars().all()
            if not rows:
                return None
            if len(rows) > 1:
                # Should not happen (unique constraint), but degrade gracefully.
                import logging

                logging.getLogger(__name__).warning(
                    "Duplicate secret rows for provider=%s key=%s; using latest",
                    provider_id,
                    key_name,
                )
            sec = rows[0]
            try:
                return decrypt_secret(sec.encrypted_value)
            except Exception:
                # Decryption failure: surface to operators without exposing value.
                raise ValueError(
                    f"secret for provider={provider_id!r} key={key_name!r} could not be decrypted "
                    "(key rotation may be required)"
                ) from None

    async def get_secrets(self, provider_id: str) -> dict:
        """Return all decrypted secrets for a provider as {key_name: value}.

        Used internally by adapters only; values are never exposed via API responses.
        Secrets that fail to decrypt are skipped (operator-visible via logs),
        never crashing aggregation.
        """
        async with db.SessionLocal() as s:
            res = await s.execute(select(ProviderSecret).where(ProviderSecret.provider_id == provider_id))
            out = {}
            for sec in res.scalars().all():
                try:
                    out[sec.key_name] = decrypt_secret(sec.encrypted_value)
                except Exception:
                    import logging

                    logging.getLogger(__name__).warning(
                        "Skipping undecryptable secret provider=%s key=%s",
                        provider_id,
                        sec.key_name,
                    )
                    continue
            return out

    # -- endpoint registry -------------------------------------------------

    async def list_endpoints(self, provider_id: str | None = None):
        async with db.SessionLocal() as s:
            q = select(Endpoint)
            if provider_id is not None:
                q = q.where(Endpoint.provider_id == provider_id)
            res = await s.execute(q)
            return [self._endpoint_to_record(r) for r in res.scalars().all()]

    async def get_endpoint(self, endpoint_id: str):
        async with db.SessionLocal() as s:
            r = await s.get(Endpoint, endpoint_id)
            if not r:
                return None
            return self._endpoint_to_record(r)

    async def create_endpoint(self, data: dict, actor: str | None = None):
        async with db.SessionLocal() as s:
            e = Endpoint(
                id=data["id"],
                provider_id=data["provider_id"],
                path=data["path"],
                method=data.get("method", "GET"),
                rate_limit_rpm=data.get("rate_limit_rpm", data.get("rateLimitRpm", 60)),
                timeout_ms=data.get("timeout_ms", data.get("timeoutMs", 5000)),
                schema_def=data.get("schema_def", data.get("schemaDef", {})),
            )
            s.add(e)
            await _audit(
                s,
                "endpoint.create",
                actor,
                {"endpointId": e.id, "providerId": e.provider_id, "path": e.path},
            )
            await s.commit()
            await s.refresh(e)
            return self._endpoint_to_record(e)

    async def update_endpoint(self, endpoint_id: str, data: dict, actor: str | None = None):
        async with db.SessionLocal() as s:
            e = await s.get(Endpoint, endpoint_id)
            if not e:
                return None
            for k, v in data.items():
                if v is None:
                    continue
                if k in ("path",):
                    e.path = v
                elif k in ("method",):
                    e.method = v
                elif k in ("rate_limit_rpm", "rateLimitRpm"):
                    e.rate_limit_rpm = v
                elif k in ("timeout_ms", "timeoutMs"):
                    e.timeout_ms = v
                elif k in ("schema_def", "schemaDef"):
                    e.schema_def = v
            await _audit(
                s,
                "endpoint.update",
                actor,
                {"endpointId": endpoint_id, "changedFields": list(data.keys())},
            )
            await s.commit()
            await s.refresh(e)
            return self._endpoint_to_record(e)

    async def delete_endpoint(self, endpoint_id: str, actor: str | None = None):
        async with db.SessionLocal() as s:
            e = await s.get(Endpoint, endpoint_id)
            if not e:
                return False
            await _audit(s, "endpoint.delete", actor, {"endpointId": endpoint_id})
            s.delete(e)
            await s.commit()
            return True

    # -- health updates ------------------------------------------------------

    async def update_health(
        self,
        provider_id: str,
        status: str,
        latency_ms: int | float | None = None,
        error: str | None = None,
    ):
        """Update provider health status, latency, and circuit-breaker state.

        Persists to the Provider row and rehydrates the in-memory circuit
        breaker so subsequent execution decisions reflect current health.
        """
        async with db.SessionLocal() as s:
            p = await s.get(Provider, provider_id)
            if not p:
                return
            p.health_status = status
            p.latency_ms = int(latency_ms) if latency_ms is not None else None
            p.last_checked = datetime.now(UTC)
            # Use status (not error truthiness) to determine success/failure.
            # A status of "unhealthy" must always increment failures, even when
            # no error string is provided (e.g. HTTP 500 with empty body).
            if status != "healthy":
                p.consecutive_failures = (p.consecutive_failures or 0) + 1
            else:
                p.consecutive_failures = 0
                p.circuit_state = "closed"
                p.circuit_opened_at = None
            await _audit(
                s,
                "provider.health_update",
                None,
                {"providerId": provider_id, "status": status, "latencyMs": latency_ms},
            )
            await s.commit()
            await s.refresh(p)

        # Rehydrate circuit breaker from persisted state.
        cb = self._cb(provider_id)
        cb.consecutive_failures = p.consecutive_failures or 0
        cb.state = p.circuit_state or "closed"
        cb.opened_at = None
        cb.opened_at_wall = None
        cb._probe_consumed = False
        if p.circuit_state == "open" and p.circuit_opened_at is not None:
            import calendar
            import time as _time

            wall = calendar.timegm(p.circuit_opened_at.timetuple())
            elapsed = _time.time() - wall
            if elapsed < cb.cooldown_seconds:
                cb.state = "open"
                cb.opened_at = _time.monotonic() - elapsed
                cb.opened_at_wall = wall

    def _endpoint_to_record(self, e: Endpoint):
        return {
            "id": e.id,
            "providerId": e.provider_id,
            "path": e.path,
            "method": e.method,
            "rateLimitRpm": e.rate_limit_rpm,
            "timeoutMs": e.timeout_ms,
            "schemaDef": e.schema_def,
        }

    # -- secret-key rotation ----------------------------------------------

    async def rotate_secret_key(self, new_secret_key: str, actor: str | None = None):
        """Rotate the Fernet secret key used to encrypt provider secrets.

        Procedure:
          1. Re-encrypt every existing secret with the new key.
          2. Update AGGREGATOR_SECRET_KEY to new_secret_key for subsequent
             encrypt/decrypt calls (caller must set env before next startup).

        The old key must remain available until this completes; after
        rotation, only the new key can decrypt. Operators should keep the
        previous key in a secure vault for rollback.
        """
        from .security import _get_fernet, encrypt_secret as _enc, decrypt_secret as _dec

        # Capture current fernet (old key) before rotating.
        old_fernet = _get_fernet()
        # Temporarily swap in a fernet built from the new key for encryption,
        # while still using old fernet to decrypt existing rows.
        import hashlib
        import base64
        from cryptography.fernet import Fernet

        new_digest = hashlib.sha256(new_secret_key.encode()).digest()
        new_fernet = Fernet(base64.urlsafe_b64encode(new_digest))

        async with db.SessionLocal() as s:
            res = await s.execute(select(ProviderSecret))
            rows = res.scalars().all()
            count = 0
            for sec in rows:
                try:
                    plaintext = old_fernet.decrypt(sec.encrypted_value.encode()).decode()
                except Exception:
                    # Cannot decrypt with old key; skip (operator must intervene).
                    continue
                sec.encrypted_value = new_fernet.encrypt(plaintext.encode()).decode()
                sec.updated_at = datetime.now(UTC)
                count += 1
            await _audit(
                s,
                "secret.rotate",
                actor,
                {"reencryptedCount": count},
            )
            await s.commit()
        # Rotate the in-process fernet to the new key so future operations use it.
        from . import security as _security

        _security._fernet = new_fernet
        return {"reencrypted": count}
