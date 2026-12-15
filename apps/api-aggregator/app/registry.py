from datetime import datetime
from typing import Optional
from sqlalchemy import select
from . import db
from .models import Provider, ProviderSecret, Endpoint
from .security import encrypt_secret, decrypt_secret
from .circuit_breaker import CircuitBreaker
from .config import CIRCUIT_FAILURE_THRESHOLD, CIRCUIT_COOLDOWN_SECONDS


class Registry:
    def __init__(self):
        self.circuit_breakers: dict = {}

    def _cb(self, pid: str, threshold: int = None, cooldown: int = None) -> CircuitBreaker:
        if pid not in self.circuit_breakers:
            self.circuit_breakers[pid] = CircuitBreaker(
                failure_threshold=threshold if threshold is not None else CIRCUIT_FAILURE_THRESHOLD,
                cooldown_seconds=cooldown if cooldown is not None else CIRCUIT_COOLDOWN_SECONDS,
            )
        return self.circuit_breakers[pid]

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

    async def create_provider(self, data: dict):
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
            await s.commit()
            await s.refresh(p)
            return self._to_record(p)

    async def update_provider(self, pid: str, data: dict):
        async with db.SessionLocal() as s:
            p = await s.get(Provider, pid)
            if not p:
                return None
            for k, v in data.items():
                if v is None:
                    continue
                if k == "name":
                    p.name = v
                elif k == "protocol":
                    p.protocol = v
                elif k == "baseUrl":
                    p.base_url = v
                elif k == "authType":
                    p.auth_type = v
                elif k == "capabilities":
                    p.capabilities = v
                elif k == "priority":
                    p.priority = v
                elif k == "enabled":
                    p.enabled = v
                elif k == "config":
                    p.config = v
            await s.commit()
            await s.refresh(p)
            return self._to_record(p)

    async def delete_provider(self, pid: str):
        async with db.SessionLocal() as s:
            p = await s.get(Provider, pid)
            if not p:
                return False
            await s.delete(p)
            await s.commit()
            self.circuit_breakers.pop(pid, None)
            return True

    async def store_secret(self, provider_id: str, key_name: str, value: str):
        import uuid
        async with db.SessionLocal() as s:
            # upsert by provider+key
            res = await s.execute(select(ProviderSecret).where(ProviderSecret.provider_id == provider_id, ProviderSecret.key_name == key_name))
            existing = res.scalar_one_or_none()
            if existing:
                existing.encrypted_value = encrypt_secret(value)
                await s.commit()
                return True
            sec = ProviderSecret(id=str(uuid.uuid4()), provider_id=provider_id, key_name=key_name, encrypted_value=encrypt_secret(value))
            s.add(sec)
            await s.commit()
            return True

    async def get_secret(self, provider_id: str, key_name: str) -> Optional[str]:
        async with db.SessionLocal() as s:
            res = await s.execute(select(ProviderSecret).where(ProviderSecret.provider_id == provider_id, ProviderSecret.key_name == key_name))
            sec = res.scalar_one_or_none()
            if not sec:
                return None
            return decrypt_secret(sec.encrypted_value)

    async def get_secrets(self, provider_id: str) -> dict:
        """Return all decrypted secrets for a provider as {key_name: value}.

        Used internally by adapters only; values are never exposed via API responses.
        """
        async with db.SessionLocal() as s:
            res = await s.execute(select(ProviderSecret).where(ProviderSecret.provider_id == provider_id))
            out = {}
            for sec in res.scalars().all():
                try:
                    out[sec.key_name] = decrypt_secret(sec.encrypted_value)
                except Exception:
                    continue
            return out

    async def update_health(self, pid: str, status: str, latency_ms: float = None, error: str = None):
        async with db.SessionLocal() as s:
            p = await s.get(Provider, pid)
            if not p:
                return
            p.health_status = status
            p.last_checked = datetime.utcnow()
            if latency_ms is not None:
                p.latency_ms = latency_ms
            # Mirror the engine-owned circuit breaker into the historical
            # record only; the engine is the sole mutator of breaker state so
            # failures are counted exactly once.
            cb = self._cb(pid)
            p.consecutive_failures = cb.consecutive_failures
            p.circuit_state = cb.state
            p.circuit_opened_at = (
                datetime.utcfromtimestamp(cb.opened_at_wall) if cb.opened_at_wall else None
            )
            await s.commit()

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
