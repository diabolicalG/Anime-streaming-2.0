import rateLimit from 'express-rate-limit';
import type { Request } from 'express';
import { env } from '../config/env';

/**
 * Watch-progress saves (POST /api/user/history) fire every 15s while a
 * video plays. At the global budget (default 100 req / 15 min / IP) a
 * single viewer exhausts the limit in ~25 minutes of playback. Progress
 * saves therefore skip the global limiter and get their own generous
 * per-user limiter instead — every other route stays fully limited.
 */
export function isProgressSaveRequest(req: Request): boolean {
  if (req.method !== 'POST') return false;
  const path = req.path.replace(/\/+$/, '');
  return path === '/api/user/history' || path === '/user/history';
}

const rateLimitMessage = (message: string) => ({
  success: false,
  error: {
    code: 'RATE_LIMIT_EXCEEDED',
    message,
  },
});

export const rateLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_MAX_REQUESTS,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => isProgressSaveRequest(req),
  message: rateLimitMessage('Too many requests, please try again later'),
  keyGenerator: (req) => req.ip || 'unknown',
});

/**
 * Dedicated limiter for progress saves: 15s cadence = 4/min, so 60/min per
 * user (falling back to IP before auth context exists) is 15x headroom
 * while still bounding abuse.
 */
export const progressRateLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage('Too many progress saves, please try again later'),
  keyGenerator: (req) =>
    (req as Request & { user?: { userId?: string } }).user?.userId || req.ip || 'unknown',
});

export const strictRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage('Too many attempts, please try again later'),
});
