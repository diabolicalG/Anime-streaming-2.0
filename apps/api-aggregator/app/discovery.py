import os
import httpx
from .config import DISCOVERY_TARGETS
from .registry import Registry


async def discover(registry: Registry):
    for t in DISCOVERY_TARGETS:
        base_url = os.getenv(t["base_url_env"], t["default_url"])
        pid = t["id"]
        existing = await registry.get_provider(pid)
        if existing:
            # update base url maybe
            await registry.update_provider(pid, {"baseUrl": base_url})
            continue
        try:
            await registry.create_provider({
                "id": pid,
                "name": t["name"],
                "protocol": t["protocol"],
                "baseUrl": base_url,
                "authType": "none",
                "capabilities": t["capabilities"],
                "priority": t["priority"],
                "enabled": True,
                "config": {"health_path": t.get("health_path")},
            })
        except Exception:
            pass
EOF_MARKER = None
