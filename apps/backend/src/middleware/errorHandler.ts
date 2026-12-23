import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { env } from '../config/env';

export class AppError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    public message: string,
    public details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/**
 * Redact sensitive values from error details before sending to client.
 * Prevents secrets, tokens, passwords, and keys from leaking in API responses.
 */
function redactSecrets(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    const sensitivePatterns = [
      /password/i, /secret/i, /token/i, /key/i, /credential/i,
      /auth/i, /jwt/i, /refresh/i, /access/i,
    ];
    if (sensitivePatterns.some((p) => p.test(value))) {
      return '[REDACTED]';
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((v) => redactSecrets(v));
  }
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (/password|secret|token|key|credential|auth|jwt|refresh|access/i.test(key)) {
        result[key] = '[REDACTED]';
      } else {
        result[key] = redactSecrets(val);
      }
    }
    return result;
  }
  return value;
}

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.path}`, redactSecrets(err));

  // Check for AppError-style error first (before instanceof checks that may
  // fail due to module duplication in vitest environments)
  const sc = (err as any).statusCode;
  const cd = (err as any).code;
  if (sc !== undefined && cd !== undefined && typeof sc === 'number') {
    res.status(sc).json({
      success: false,
      error: {
        code: cd,
        message: err.message,
        details: redactSecrets((err as any).details),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request data',
        details: err.flatten().fieldErrors,
      },
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res.status(409).json({
        success: false,
        error: {
          code: 'CONFLICT',
          message: 'A record with this value already exists',
        },
      });
      return;
    }
  }

  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: env.NODE_ENV === 'production' ? 'An unexpected error occurred' : err.message,
    },
  });
};

export const notFoundHandler = (req: Request, res: Response): void => {
  res.status(404).json({
    success: false,
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.path} not found`,
    },
  });
};
