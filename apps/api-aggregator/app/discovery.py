import json
import logging
import os

from .config import DISCOVERY_TARGETS
from .registry import Registry
from .security import redact

logger = logging.getLogger(__name__)


async def _register(registry: Registry, spec: dict):
    pid = spec.get("id")
    base_url = spec.get("baseUrl") or spec.get("base_url")
    if not pid or not base_url:
        logger.error("Discovery: provider spec missing id/baseUrl, skipped: %s", redact(str(spec)[:120]))
        return
    existing = await registry.get_provider(pid)
    if existing:
        await registry.update_provider(pid, {"baseUrl": base_url})
        return
    try:
        await registry.create_provider({
            "id": pid,
            "name": spec.get("name", pid),
            "protocol": spec.get("protocol", "rest"),
            "baseUrl": base_url,
            "authType": spec.get("authType", "none"),
            "capabilities": spec.get("capabilities", []),
            "priority": spec.get("priority", 5),
            "enabled": True,
            "config": spec.get("config") or {"health_path": spec.get("health_path")},
        })
    except Exception as e:
        logger.warning("Discovery: provider %s not registered (%s)", pid, type(e).__name__)


def _extra_providers_from_env() -> list:
    """Operator-defined providers via AGGREGATOR_EXTRA_PROVIDERS_JSON.

    Lets new providers be onboarded by configuration alone (no core change):
    a JSON list of {id, name, protocol, baseUrl, authType, capabilities,
    priority, config} objects. Malformed input is logged loudly and skipped
    (startup continues with built-in targets).
    """
    raw = os.getenv("AGGREGATOR_EXTRA_PROVIDERS_JSON")
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except Exception as e:
        logger.error("AGGREGATOR_EXTRA_PROVIDERS_JSON is not valid JSON (%s); ignoring extra providers", type(e).__name__)
        return []
    if not isinstance(parsed, list):
        logger.error("AGGREGATOR_EXTRA_PROVIDERS_JSON must be a JSON list; ignoring")
        return []
    return parsed


async def discover(registry: Registry):
    for t in DISCOVERY_TARGETS:
        base_url = os.getenv(t["base_url_env"], t["default_url"])
        await _register(registry, {
            "id": t["id"],
            "name": t["name"],
            "protocol": t["protocol"],
            "baseUrl": base_url,
            "authType": "none",
            "capabilities": t["capabilities"],
            "priority": t["priority"],
            "config": {"health_path": t.get("health_path")},
        })
    for spec in _extra_providers_from_env():
        if isinstance(spec, dict):
            await _register(registry, spec)
