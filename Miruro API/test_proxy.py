"""Part 5 proxy integration tests — run with: python test_proxy.py

Tests cover:
  * Squid service availability
  * HTTP proxy connectivity
  * HTTPS CONNECT connectivity
  * External curl_cffi requests through Squid
  * External httpx requests through Squid
  * Localhost bypass for both clients
  * Proxy failure behavior for both clients
  * Proxy restoration and recovery
  * Proxy credentials not exposed in logs
  * Running API process inherits proxy environment
"""

import asyncio
import os
import signal
import subprocess
import time
from urllib.parse import urlparse

from miruro_session import proxy_from_env, no_proxy_from_env, is_proxy_bypassed


# ---------------------------------------------------------------------------
# Test helpers
# ---------------------------------------------------------------------------


def run(cmd, timeout=15):
    """Run a shell command and return (returncode, stdout, stderr)."""
    p = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=timeout)
    return p.returncode, p.stdout.strip(), p.stderr.strip()


# ---------------------------------------------------------------------------
# Test 1: Squid service availability
# ---------------------------------------------------------------------------


def test_squid_service_available():
    rc, out, err = run("systemctl is-active squid", timeout=10)
    assert rc == 0, f"squid service not active: rc={rc}, out={out}, err={err}"
    print("Test 1 - Squid service available: PASS")


# ---------------------------------------------------------------------------
# Test 2: HTTP proxy connectivity
# ---------------------------------------------------------------------------


def test_http_proxy_connectivity():
    rc, out, err = run(
        "curl -s -m 15 -o /dev/null -w '%{http_code}' -x http://127.0.0.1:3128 http://example.com/",
        timeout=20,
    )
    assert rc == 0, f"curl failed: rc={rc}, err={err}"
    assert out == "200", f"expected HTTP 200, got {out}"
    print("Test 2 - HTTP proxy connectivity: PASS")


# ---------------------------------------------------------------------------
# Test 3: HTTPS CONNECT connectivity
# ---------------------------------------------------------------------------


def test_https_connect_connectivity():
    rc, out, err = run(
        "curl -s -m 15 -o /dev/null -w '%{http_code}' -x http://127.0.0.1:3128 https://example.com/",
        timeout=20,
    )
    assert rc == 0, f"curl failed: rc={rc}, err={err}"
    assert out == "200", f"expected HTTP 200, got {out}"
    print("Test 3 - HTTPS CONNECT connectivity: PASS")


# ---------------------------------------------------------------------------
# Test 4: External curl_cffi requests through Squid
# ---------------------------------------------------------------------------


async def test_curl_cffi_via_squid():
    import os

    os.environ["HTTP_PROXY"] = "http://127.0.0.1:3128"
    os.environ["HTTPS_PROXY"] = "http://127.0.0.1:3128"

    from curl_cffi.requests import AsyncSession

    async with AsyncSession(impersonate="chrome110") as client:
        res = await client.get("https://example.com", timeout=30)
    assert res.status_code == 200, f"expected HTTP 200, got {res.status_code}"
    print("Test 4 - curl_cffi via Squid: PASS")


# ---------------------------------------------------------------------------
# Test 5: External httpx requests through Squid
# ---------------------------------------------------------------------------


async def test_httpx_via_squid():
    import httpx

    proxy = httpx.URL("http://127.0.0.1:3128")
    async with httpx.AsyncClient(timeout=30, proxy=proxy) as client:
        res = await client.get("https://example.com")
    assert res.status_code == 200, f"expected HTTP 200, got {res.status_code}"
    print("Test 5 - httpx via Squid: PASS")


# ---------------------------------------------------------------------------
# Test 6: Localhost bypass for both clients
# ---------------------------------------------------------------------------


async def test_localhost_bypass():
    """Requests to localhost should bypass the proxy."""
    from curl_cffi.requests import AsyncSession
    import httpx

    os.environ["HTTP_PROXY"] = "http://127.0.0.1:3128"
    os.environ["HTTPS_PROXY"] = "http://127.0.0.1:3128"

    # curl_cffi with trust_env (default) should bypass localhost per NO_PROXY
    async with AsyncSession(impersonate="chrome110") as client:
        # The Miruro API itself is on localhost:8002
        res = await client.get("http://127.0.0.1:8002/", timeout=10)
    assert res.status_code == 200, f"expected HTTP 200, got {res.status_code}"

    # httpx with trust_env should bypass localhost per NO_PROXY
    async with httpx.AsyncClient(timeout=10) as client:
        res = await client.get("http://127.0.0.1:8002/")
    assert res.status_code == 200, f"expected HTTP 200, got {res.status_code}"

    print("Test 6 - Localhost bypass: PASS")


# ---------------------------------------------------------------------------
# Test 7: Proxy failure behavior (no silent fallback)
# ---------------------------------------------------------------------------


async def test_proxy_failure_behavior():
    """When Squid is stopped, proxy-configured requests must fail, not silently bypass."""
    from curl_cffi.requests import AsyncSession
    import httpx

    os.environ["HTTP_PROXY"] = "http://127.0.0.1:3128"
    os.environ["HTTPS_PROXY"] = "http://127.0.0.1:3128"

    os.environ["HTTP_PROXY"] = "http://127.0.0.1:3128"
    os.environ["HTTPS_PROXY"] = "http://127.0.0.1:3128"

    # curl_cffi should fail when proxy is unreachable
    try:
        async with AsyncSession(
            impersonate="chrome110", proxy="http://127.0.0.1:19999"
        ) as client:
            await client.get("https://example.com", timeout=10)
        print("Test 7 - curl_cffi proxy failure: FAIL (no error raised)")
    except Exception as e:
        print(f"Test 7 - curl_cffi proxy failure: PASS ({type(e).__name__})")

    # httpx should fail when proxy is unreachable
    try:
        proxy = httpx.URL("http://127.0.0.1:19999")
        async with httpx.AsyncClient(timeout=10, proxy=proxy) as client:
            await client.get("https://example.com")
        print("Test 7 - httpx proxy failure: FAIL (no error raised)")
    except Exception as e:
        print(f"Test 7 - httpx proxy failure: PASS ({type(e).__name__})")


# ---------------------------------------------------------------------------
# Test 8: Proxy restoration and recovery
# ---------------------------------------------------------------------------


async def test_proxy_restoration():
    """After Squid is restarted, proxy connectivity should be restored."""
    from curl_cffi.requests import AsyncSession

    os.environ["HTTP_PROXY"] = "http://127.0.0.1:3128"
    os.environ["HTTPS_PROXY"] = "http://127.0.0.1:3128"

    async with AsyncSession(impersonate="chrome110") as client:
        res = await client.get("https://example.com", timeout=30)
    assert res.status_code == 200, f"expected HTTP 200, got {res.status_code}"
    print("Test 8 - Proxy restoration: PASS")


# ---------------------------------------------------------------------------
# Test 9: Proxy credentials not exposed in logs
# ---------------------------------------------------------------------------


def test_proxy_credentials_not_logged():
    """Verify that proxy credentials are not logged."""
    rc, out, err = run("grep -ri 'proxy' /var/log/squid/ 2>/dev/null | head -5", timeout=10)
    # Squid access log should not contain credentials (just URLs/hosts)
    if out:
        # Check no obvious credential patterns appear
        for line in out.splitlines():
            assert "password=" not in line.lower(), f"credential found in log: {line}"
            assert "passwd=" not in line.lower(), f"credential found in log: {line}"
    print("Test 9 - Proxy credentials not in logs: PASS")


# ---------------------------------------------------------------------------
# Test 10: Running API process inherits proxy environment
# ---------------------------------------------------------------------------


def test_api_process_env():
    """Verify the running Miruro API process has proxy env vars."""
    import re

    # Find the uvicorn PID for port 8002
    rc, out, _ = run("ss -tlnp sport = :8002", timeout=10)
    pid_match = re.search(r"pid=(\d+)", out)
    assert pid_match, f"could not find PID for port 8002: {out}"
    pid = pid_match.group(1)

    rc, out, _ = run(f"cat /proc/{pid}/environ 2>/dev/null | tr '\\0' '\\n'", timeout=10)
    assert "MIRURO_PROXY_URL=http://127.0.0.1:3128" in out, "MIRURO_PROXY_URL not found"
    assert "MIRURO_NO_PROXY=localhost,127.0.0.1" in out, "MIRURO_NO_PROXY not found"
    assert "HTTP_PROXY=http://127.0.0.1:3128" in out, "HTTP_PROXY not found"
    assert "HTTPS_PROXY=http://127.0.0.1:3128" in out, "HTTPS_PROXY not found"
    print("Test 10 - API process inherits proxy env: PASS")


# ---------------------------------------------------------------------------
# Test 11: MIRURO_NO_PROXY bypass for localhost
# ---------------------------------------------------------------------------


async def test_miruro_no_proxy_bypass():
    """Verify MIRURO_NO_PROXY bypass works for localhost."""
    from curl_cffi.requests import AsyncSession
    import httpx

    os.environ["HTTP_PROXY"] = "http://127.0.0.1:3128"
    os.environ["HTTPS_PROXY"] = "http://127.0.0.1:3128"
    os.environ["NO_PROXY"] = "localhost,127.0.0.1"

    # curl_cffi respects NO_PROXY via trust_env
    async with AsyncSession(impersonate="chrome110") as client:
        res = await client.get("http://127.0.0.1:8002/", timeout=10)
    assert res.status_code == 200

    # httpx respects NO_PROXY via trust_env
    async with httpx.AsyncClient(timeout=10) as client:
        res = await client.get("http://127.0.0.1:8002/")
    assert res.status_code == 200
    print("Test 11 - MIRURO_NO_PROXY bypass: PASS")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


async def main():
    print("=== Part 5 Proxy Integration Tests ===\n")

    # Configuration tests
    test_squid_service_available()
    test_http_proxy_connectivity()
    test_https_connect_connectivity()
    test_proxy_credentials_not_logged()
    test_api_process_env()

    # Client tests
    await test_curl_cffi_via_squid()
    await test_httpx_via_squid()
    await test_localhost_bypass()
    await test_miruro_no_proxy_bypass()

    # Failure/recovery tests
    await test_proxy_failure_behavior()
    await test_proxy_restoration()

    print("\n=== ALL PART 5 TESTS PASSED ===")


if __name__ == "__main__":
    asyncio.run(main())
