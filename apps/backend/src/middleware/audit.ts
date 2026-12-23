import { Request, Response, NextFunction } from 'express';
import { auditService, AuditAction } from '../services/auditService';

/**
 * Audit logging middleware.
 * Logs all mutating (POST/PUT/PATCH/DELETE) requests to /api endpoints
 * with user identity, action, target, and sanitized details (no secrets).
 */
export function auditMiddleware(req: Request, res: Response, next: NextFunction): void {
  const originalSend = res.send.bind(res);

  res.send = function (body: any): Response {
    // Only log successful mutating requests
    if (res.statusCode >= 200 && res.statusCode < 300) {
      const method = req.method;
      const path = req.path;

      // Only audit mutating operations
      if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
        const action = mapMethodToAction(method, path);
        const target = mapTarget(method, path);

        // Build sanitized detail (exclude secrets)
        const detail: Record<string, unknown> = {};
        if (req.body && typeof req.body === 'object') {
          for (const [key, value] of Object.entries(req.body)) {
            if (isSensitiveField(key)) continue;
            detail[key] = '[REDACTED]';
          }
        }

        auditService
          .log({
            userId: (req as any).user?.userId ?? undefined,
            action: action,
            target: target,
            detail: Object.keys(detail).length > 0 ? detail : undefined,
            ip: req.ip,
            userAgent: req.get('User-Agent') ?? undefined,
          })
          .catch(() => {
            // Audit failures must never crash the request
          });
      }
    }

    return originalSend(body);
  };

  next();
}

/**
 * Map HTTP method + path to an audit action.
 */
function mapMethodToAction(method: string, path: string): AuditAction {
  const upper = method.toUpperCase();
  const p = path.toLowerCase();

  if (p.includes('/providers')) {
    if (upper === 'POST') return 'PROVIDER_CREATE';
    if (upper === 'PUT' || upper === 'PATCH') return 'PROVIDER_UPDATE';
    if (upper === 'DELETE') return 'PROVIDER_DELETE';
  }
  if (p.includes('/secret')) {
    if (upper === 'POST') return 'SECRET_CREATE';
    if (upper === 'PUT' || upper === 'PATCH') return 'SECRET_UPDATE';
    if (upper === 'DELETE') return 'SECRET_DELETE';
    if (p.includes('rotate')) return 'SECRET_ROTATE';
  }
  if (p.includes('/users')) {
    if (upper === 'POST') return 'USER_CREATE';
    if (upper === 'PUT' || upper === 'PATCH') return 'USER_UPDATE';
    if (upper === 'DELETE') return 'USER_DELETE';
  }
  if (p.includes('/config')) {
    if (upper === 'PUT' || upper === 'PATCH') return 'CONFIG_CHANGE';
  }
  if (p.includes('/sync')) {
    if (upper === 'POST') return 'SYNC_JOB_CREATE';
    if (upper === 'DELETE') return 'SYNC_JOB_DELETE';
  }

  return 'ADMIN_ACTION';
}

/**
 * Map path to a target identifier for auditing.
 */
function mapTarget(method: string, path: string): string | undefined {
  const p = path.toLowerCase();

  // Extract ID from path like /api/providers/:id
  const idMatch = p.match(/\/([a-z0-9-]+)$/);
  if (idMatch) {
    return idMatch[1];
  }

  return undefined;
}

/**
 * Check if a field name indicates a sensitive value that should be redacted.
 */
function isSensitiveField(key: string): boolean {
  const sensitive = [
    'password',
    'passwordhash',
    'secret',
    'token',
    'key',
    'credential',
    'auth',
    'jwt',
    'refresh',
    'access',
  ];
  const k = key.toLowerCase();
  return sensitive.some((s) => k.includes(s));
}
