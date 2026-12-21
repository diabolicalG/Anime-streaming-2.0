"""SSRF protection: URL validation, redirect destination revalidation,
private-address blocking, protocol restriction, trusted allowlist.

All outbound provider requests should be validated through `validate_url()`
before the HTTP client is allowed to connect. Redirect destinations are
re-validated on every redirect via `validate_redirect()`.
"""
import ipaddress
import logging
import os
import re
from urllib.parse import urlparse

logger = logging.getLogger(__name__)

# Only http/https are permitted for provider outbound requests.
ALLOWED_SCHEMES = {"http", "https"}

# Default blocked address categories (RFC 1918 private, loopback, link-local,
# cloud metadata). Explicitly trusted hosts may still be allowed via
# TRUSTED_INTERNAL_HOSTS.
_BLOCKED_CIDRS = [
    "127.0.0.0/8",      # loopback
    "10.0.0.0/8",       # RFC 1918
    "172.16.0.0/12",    # RFC 1918
    "192.168.0.0/16",   # RFC 1918
    "169.254.0.0/16",   # link-local (AWS/Azure/GCP metadata)
    "::1/128",          # IPv6 loopback
    "fc00::/7",         # IPv6 unique local
    "fe80::/10",        # IPv6 link-local
    "224.0.0.0/4",      # multicast
    "240.0.0.0/4",      # reserved
]
_BLOCKED_NETWORKS = [ipaddress.ip_network(c) for c in _BLOCKED_CIDRS]

# AWS / GCP / Azure metadata hostnames (defense in depth even if IP-based
# blocking is bypassed via DNS).
_METADATA_HOSTS = {
    "169.254.169.254",        # AWS / Azure / GCP metadata IP
    "metadata.google.internal",
    "metadata.azure.com",
    "localhost",
    "localhost.localdomain",
}


def _load_trusted_internal_hosts() -> set[str]:
    """Comma-separated list of hostnames/IPs explicitly permitted for
    internal ecosystem communication (e.g. anime-backend, shivra, kuhi,
    miruro, moviebox, anivexa sidecars in Compose)."""
    raw = os.getenv("TRUSTED_INTERNAL_HOSTS", "")
    return {h.strip().lower() for h in raw.split(",") if h.strip()}


_TRUSTED_INTERNAL_HOSTS = _load_trusted_internal_hosts()


def _is_private_address(host: str) -> bool:
    """Return True if `host` resolves to a blocked/private address."""
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        # Not a literal IP; DNS resolution happens at connect time. We
        # cannot pre-validate, but we can flag metadata hostnames.
        return host.lower() in _METADATA_HOSTS
    return any(ip in net for net in _BLOCKED_NETWORKS)


def _has_credentials(parsed) -> bool:
    return bool(parsed.username or parsed.password)


def validate_url(url: str, *, trusted_internal: bool = False) -> str:
    """Validate an outbound request URL.

    - Scheme must be http or https.
    - Host must not be loopback/private/link-local/metadata unless
      `trusted_internal=True` AND the host is in TRUSTED_INTERNAL_HOSTS.
    - No userinfo/credentials in the URL.
    - No fragment.
    Returns the normalized URL. Raises ValueError on any violation.
    """
    if not url or not isinstance(url, str):
        raise ValueError("URL is required")

    try:
        parsed = urlparse(url.strip())
    except Exception:
        raise ValueError("Invalid URL")

    scheme = parsed.scheme.lower()
    if scheme not in ALLOWED_SCHEMES:
        raise ValueError(f"Unsupported scheme: {scheme!r}")

    host = parsed.hostname or ""
    if not host:
        raise ValueError("URL must include a host")

    if _has_credentials(parsed):
        raise ValueError("Credentials are not allowed in provider URLs")

    if parsed.fragment:
        raise ValueError("Fragments are not allowed in provider URLs")

    if host.lower() in _METADATA_HOSTS:
        raise ValueError("Cloud metadata endpoints are prohibited")

    if _is_private_address(host):
        if not trusted_internal or host.lower() not in _TRUSTED_INTERNAL_HOSTS:
            raise ValueError(
                f"Private/internal destination blocked: {host}"
            )

    return url


def validate_redirect(original_url: str, redirect_url: str) -> str:
    """Revalidate a redirect destination.

    The redirect target must pass the same rules as the original URL, plus
    it must not redirect from a public-facing provider to a private/internal
    destination (which would bypass SSRF protection via a trusted provider
    acting as a proxy).

    Returns the validated redirect URL, or raises ValueError.
    """
    orig_parsed = urlparse(original_url)
    target_parsed = urlparse(redirect_url)

    # Public -> private redirect is blocked before even validating the target.
    if (orig_parsed.hostname and target_parsed.hostname
            and not _is_private_address(orig_parsed.hostname)
            and _is_private_address(target_parsed.hostname)):
        raise ValueError(
            f"Redirect from public host to private destination blocked: {target_parsed.hostname}"
        )

    return validate_url(redirect_url)
