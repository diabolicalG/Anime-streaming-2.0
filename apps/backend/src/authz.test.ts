import express from 'express';
import 'express-async-errors';
import http from 'node:http';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sign } from 'jsonwebtoken';
import { errorHandler } from './middleware/errorHandler';
import { authMiddleware, requireRole } from './middleware/auth';
import { validate } from './middleware/validation';

vi.mock('./config/prisma', () => ({
  prisma: {
    user: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    refreshToken: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}));

const registerSchema = z.object({
  body: z.object({
    email: z.string().email(),
    username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9_]+$/),
    password: z.string().min(8).max(128),
  }),
});

const loginSchema = z.object({
  body: z.object({
    email: z.string().email(),
    password: z.string(),
  }),
});

const passwordHash = bcrypt.hashSync('correctPassword123', 12);

const adminUser = {
  id: 'user-1',
  email: 'admin@example.com',
  username: 'admin',
  role: 'ADMIN' as const,
};

const regularUser = {
  id: 'user-1',
  email: 'user@example.com',
  username: 'user',
  role: 'USER' as const,
};

const JWT_SECRET = 'your-super-secret-jwt-key-min-32-chars-change-in-production';

function buildApp(protectedHandler: (req: any, res: any) => void) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.post('/auth/test-endpoint', authMiddleware, requireRole('ADMIN'), protectedHandler);
  app.use(errorHandler);
  return app;
}

function request(server: http.Server, method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
  return new Promise<{ status: number; json: any; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('server not listening');
    const headers: Record<string, string> = { ...extraHeaders };
    if (payload) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(Buffer.byteLength(payload));
    }
    const req = http.request({ hostname: '127.0.0.1', port: (address as { port: number }).port, path, method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(Buffer.concat(chunks).toString('utf8')), headers: res.headers }));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function makeAccessToken(opts: { role?: string; expired?: boolean } = {}) {
  return sign({ userId: 'user-1', email: 'test@example.com', role: opts.role ?? 'USER', type: 'access' }, JWT_SECRET, { expiresIn: opts.expired ? -1 : '15m' });
}

describe('Authorization - Role Boundaries', () => {
  let server: http.Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
    vi.resetAllMocks();
  });

  it('allows ADMIN role to access admin-only endpoint', async () => {
    const { prisma } = await import('./config/prisma');
    (prisma as any).user.findUnique.mockResolvedValue(adminUser);

    server = buildApp((_req, res) => {
      res.json({ success: true, data: { message: 'admin access granted' } });
    }).listen(0);

    const res = await request(server!, 'POST', '/auth/test-endpoint', undefined, {
      Cookie: `accessToken=${makeAccessToken({ role: 'ADMIN' })}`,
    });

    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
  });

  it('denies USER role access to admin-only endpoint', async () => {
    const { prisma } = await import('./config/prisma');
    (prisma as any).user.findUnique.mockResolvedValue(regularUser);

    server = buildApp((_req, res) => {
      res.json({ success: true, data: { message: 'admin access granted' } });
    }).listen(0);

    const res = await request(server!, 'POST', '/auth/test-endpoint', undefined, {
      Cookie: `accessToken=${makeAccessToken({ role: 'USER' })}`,
    });

    expect(res.status).toBe(403);
    expect(res.json.success).toBe(false);
    expect(res.json.error.code).toBe('FORBIDDEN');
  });

  it('returns 401 when no token provided', async () => {
    server = buildApp((_req, res) => {
      res.json({ success: true });
    }).listen(0);

    const res = await request(server!, 'POST', '/auth/test-endpoint');

    expect(res.status).toBe(401);
    expect(res.json.success).toBe(false);
  });

  it('returns 401 with expired token', async () => {
    server = buildApp((_req, res) => {
      res.json({ success: true });
    }).listen(0);

    const res = await request(server!, 'POST', '/auth/test-endpoint', undefined, {
      Cookie: `accessToken=${makeAccessToken({ role: 'ADMIN', expired: true })}`,
    });

    expect(res.status).toBe(401);
    expect(res.json.success).toBe(false);
    expect(['TOKEN_EXPIRED', 'INVALID_TOKEN']).toContain(res.json.error.code);
  });
});
