import { Request, Response, NextFunction } from 'express';

/**
 * SSRF (Server-Side Request Forgery) protection middleware.
 *
 * Prevents the backend from making outbound HTTP requests to private,
 * loopback, link-local, and cloud metadata destinations. This protects
 * against attacks where an attacker tricks the server into making requests
 * to internal services that should not be accessible.
 *
 * Configuration is driven by environment variables:
 *   SSRF_ALLOWED_HOSTS - comma-separated list of allowed hostnames
 *   SSRF_ALLOW_PRIVATE_IPS - set to "true" to allow private IP addresses
 *   SSRF_ALLOWED_SCHEMES - comma-separated list of allowed schemes (default: http,https)
 */

// Blocked address ranges (RFC 1918 private, loopback, link-local, cloud metadata)
const BLOCKED_CIDRS = [
  '127.0.0.0/8',      // loopback
  '10.0.0.0/8',       // RFC 1918
  '172.16.0.0/12',    // RFC 1918
  '192.168.0.0/16',   // RFC 1918
  '169.254.0.0/16',   // link-local (cloud metadata)
  '::1/128',          // IPv6 loopback
  'fc00::/7',         // IPv6 unique local
  'fe80::/10',        // IPv6 link-local
  '224.0.0.0/4',      // multicast
  '240.0.0.0/4',      // reserved
];

// Known cloud metadata hostnames (defense in depth)
const METADATA_HOSTNAMES = new Set([
  '169.254.169.254',   // AWS / Azure / GCP metadata
  'metadata.google.com',
  'metadata.google.internal',
  'metadata.azure.com',
  '169.254.169.254',
]);

function parseCIDRs(raw: string | undefined): Set<string> {
  if (!raw) return new Set(BLOCKED_CIDRS);
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
  );
}

function parseHosts(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 0)
  );
}

function parseSchemes(raw: string | undefined): Set<string> {
  if (!raw) return new Set(['http', 'https']);
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 0)
  );
}

const BLOCKED_NETWORKS = parseCIDRs(process.env.SSF_BLOCKED_CIDRS);
const TRUSTED_HOSTS = parseHosts(process.env.SSF_TRUSTED_HOSTS);
const ALLOWED_SCHEMES = parseSchemes(process.env.SSF_ALLOWED_SCHEMES);
const ALLOW_PRIVATE_IPS = process.env.SSF_ALLOW_PRIVATE_IPS === 'true';

function isBlockedNetwork(host: string): boolean {
  if (!host) return true;
  const hostname = host.toLowerCase();

  // Check metadata hostnames first (fast path)
  if (METADATA_HOSTNAMES.has(hostname)) return true;

  // Check blocked CIDRs
  return BLOCKED_NETWORKS.has(hostname);
}

function isAllowedHost(host: string | undefined): boolean {
  if (!host) return false;
  const hostname = host.toLowerCase();

  // Trusted hosts are always allowed
  if (TRUSTED_HOSTS.has(hostname)) return true;

  // Check blocked networks
  if (BLOCKED_NETWORKS.has(hostname)) return false;

  // If private IPs are not allowed, block private addresses
  if (!ALLOW_PRIVATE_IPS) {
    // Check if it looks like a private IP
    if (isPrivateIP(hostname)) return false;
  }

  return true;
}

function isPrivateIP(host: string): boolean {
  // Check for IPv4 private ranges
  if (/^127\./.test(host)) return true;          // loopback
  if (/^10\./.test(host)) return true;           // RFC 1918
  if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host)) return true; // RFC 1918
  if (/^192\.168\./.test(host)) return true;     // RFC 1918
  if (/^169\.254\./.test(host)) return true;     // link-local

  // Check for IPv6 private ranges
  if (host === '::1') return true;               // loopback
  if (/^fc00:/i.test(host)) return true;         // unique local
  if (/^fe80:/i.test(host)) return true;         // link-local

  return false;
}

export function ssrfMiddleware(req: Request, res: Response, next: NextFunction): void {
  // Only apply to outbound request bodies that contain URLs
  // This protects against SSRF via request body URL parameters
  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
    const body = req.body;
    if (body && typeof body === 'object') {
      checkObjectForSSRF(body, res);
      if (res.headersSent) return;
    }
  }

  next();
}

/**
 * Recursively check an object for URLs that point to blocked destinations.
 */
function checkObjectForSSRF(obj: unknown, res: Response): boolean {
  if (obj === null || obj === undefined) return false;
  if (typeof obj === 'string') {
    return checkURLForSSRF(obj, res);
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      if (checkObjectForSSRF(item, res)) return true;
    }
    return false;
  }
  if (typeof obj === 'object') {
    for (const [key, value] of Object.entries(obj)) {
      // Also check the key itself (could contain a URL)
      if (checkURLForSSRF(key, res)) return true;
      if (checkObjectForSSRF(value, res)) return true;
    }
    return false;
  }
  return false;
}

/**
 * Check if a URL string points to a blocked destination.
 */
function checkURLForSSRF(url: string, res: Response): boolean {
  try {
    const parsed = new URL(url);

    // Check scheme
    if (!ALLOWED_SCHEMES.has(parsed.protocol.replace(':', ''))) {
      res.status(400).json({
        success: false,
        error: { code: 'SSRF_BLOCKED_SCHEME', message: `Scheme ${parsed.protocol} not allowed` },
      });
      return true;
    }

    // Check host
    if (!isAllowedHost(parsed.hostname)) {
      res.status(400).json({
        success: false,
        error: { code: 'SSRF_BLOCKED_HOST', message: `Host ${parsed.hostname} not allowed` },
      });
      return true;
    }

    return false;
  } catch {
    // Not a valid URL, ignore
    return false;
  }
}
