import { prisma } from '../config/prisma';

export type AuditAction =
  | 'PROVIDER_CREATE'
  | 'PROVIDER_UPDATE'
  | 'PROVIDER_DELETE'
  | 'SECRET_CREATE'
  | 'SECRET_UPDATE'
  | 'SECRET_DELETE'
  | 'SECRET_ROTATE'
  | 'USER_CREATE'
  | 'USER_UPDATE'
  | 'USER_DELETE'
  | 'USER_ROLE_CHANGE'
  | 'CONFIG_CHANGE'
  | 'SYNC_JOB_CREATE'
  | 'SYNC_JOB_DELETE'
  | 'ADMIN_ACTION';

export interface AuditLogInput {
  userId?: string;
  action: AuditAction;
  target?: string;
  detail?: Record<string, unknown>;
  ip?: string;
  userAgent?: string;
}

/**
 * Audit logging service.
 * All sensitive administrative operations are recorded here with provider
 * identity, action, and safe detail (no secrets).
 */
export const auditService = {
  async log(input: AuditLogInput): Promise<void> {
    try {
      await prisma.auditLog.create({
        data: {
          userId: input.userId ?? null,
          action: input.action,
          target: input.target ?? null,
          detail: (input.detail ?? undefined) as any,
          ip: input.ip ?? undefined,
          userAgent: input.userAgent ?? undefined,
        },
      });
    } catch (err) {
      // Audit logging must never crash the primary request path.
      console.error('[audit] failed to write audit log:', err);
    }
  }
};
