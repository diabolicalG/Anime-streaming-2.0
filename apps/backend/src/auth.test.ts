import express from 'express';
import 'express-async-errors';
import http from 'node:http';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sign } from 'jsonwebtoken';
import { errorHandler } from './middleware/errorHandler';
import { authMiddleware } from './middleware/auth';
import { strictRateLimiter } from './middleware/rateLimiter';
import { validate } from './middleware/validation';
import { authController } from './controllers/authController';
import { env } from './config/env';

vi.mock('./config/prisma', () => ({
  prisma: {
    user: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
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

const fullUser = {
  id: 'user-1',
  email: 'test@example.com',
  username: 'testuser',
  avatarUrl: null,
  role: 'USER' as const,
  createdAt: new Date('2024-01-01T00:00:00Z'),
  preferences: {
    theme: 'dark',
    autoPlayNext: true,
    skipIntro: false,
    subtitleLang: 'en',
    videoQuality: 'auto',
    audioPreference: 'sub',
  },
};

const loginUser = { ...fullUser, passwordHash };

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.post('/auth/register', strictRateLimiter, validate(registerSchema), authController.register);
  app.post('/auth/login', strictRateLimiter, validate(loginSchema), authController.login);
  app.post('/auth/refresh', authController.refresh);
  app.post('/auth/logout', authMiddleware, authController.logout);
  app.get('/auth/me', authMiddleware, authController.me);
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

function cookie(name: string, value: string) {
  return { Cookie: `${name}=${value}` };
}

function makeAccessToken(opts: { expired?: boolean } = {}) {
  return sign({ userId: 'user-1', email: 'test@example.com', role: 'USER', type: 'access' }, env.JWT_SECRET, { expiresIn: opts.expired ? -1 : '15m' });
}

function makeRefreshToken(opts: { expired?: boolean } = {}) {
  return sign({ userId: 'user-1', email: 'test@example.com', role: 'USER', type: 'refresh' }, env.JWT_REFRESH_SECRET, { expiresIn: opts.expired ? -1 : '7d' });
}

function setCookies(resHeaders: http.IncomingHttpHeaders) {
  const raw = resHeaders['set-cookie'];
  return Array.isArray(raw) ? raw : raw ? [raw] : [];
}

describe('auth API', () => {
  let server: http.Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
    vi.resetAllMocks();
  });

  it('1. register returns 201 with full user shape including preferences', async () => {
    const { prisma } = await import('./config/prisma');
    (prisma as any).user.findFirst.mockResolvedValue(null);
    (prisma as any).user.create.mockResolvedValue(fullUser);
    (prisma as any).refreshToken.create.mockResolvedValue(undefined);

    server = buildApp().listen(0);

    const res = await request(server!, 'POST', '/auth/register', {
      email: 'test@example.com',
      username: 'testuser',
      password: 'password123',
    });

    expect(res.status).toBe(201);
    expect(res.json.success).toBe(true);
    expect(res.json.data.user).toMatchObject({ id: 'user-1', email: 'test@example.com', username: 'testuser', avatarUrl: null, role: 'USER' });
    expect(res.json.data.user).toHaveProperty('createdAt');
    expect(res.json.data.user).toHaveProperty('preferences');
    expect((prisma as any).user.create).toHaveBeenCalledTimes(1);
  });

  it('2. login returns 200 with full user shape including preferences', async () => {
    const { prisma } = await import('./config/prisma');
    (prisma as any).user.findUnique.mockResolvedValueOnce(loginUser).mockResolvedValue(fullUser);
    (prisma as any).refreshToken.create.mockResolvedValue(undefined);

    server = buildApp().listen(0);

    const res = await request(server!, 'POST', '/auth/login', { email: 'test@example.com', password: 'correctPassword123' });

    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.json.data.user).toMatchObject({ id: 'user-1', email: 'test@example.com', username: 'testuser', avatarUrl: null, role: 'USER' });
    expect(res.json.data.user).toHaveProperty('preferences');
    expect((prisma as any).user.findUnique).toHaveBeenCalledTimes(2);
    expect((prisma as any).refreshToken.create).toHaveBeenCalledTimes(1);
  });

  it('3. login with wrong password returns 401 INVALID_CREDENTIALS', async () => {
    const { prisma } = await import('./config/prisma');
    (prisma as any).user.findUnique.mockResolvedValue(loginUser);

    server = buildApp().listen(0);

    const res = await request(server!, 'POST', '/auth/login', { email: 'test@example.com', password: 'wrongPassword' });

    expect(res.status).toBe(401);
    expect(res.json.success).toBe(false);
    expect(res.json.error.code).toBe('INVALID_CREDENTIALS');
    expect((prisma as any).refreshToken.create).not.toHaveBeenCalled();
  });

  it('4. GET /auth/me with valid access token cookie returns 200 full user', async () => {
    const { prisma } = await import('./config/prisma');
    (prisma as any).user.findUnique.mockResolvedValue(fullUser);

    server = buildApp().listen(0);

    const res = await request(server!, 'GET', '/auth/me', undefined, cookie('accessToken', makeAccessToken()));

    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.json.data.user).toMatchObject({ id: 'user-1', email: 'test@example.com', username: 'testuser', avatarUrl: null, role: 'USER' });
    expect(res.json.data.user).toHaveProperty('preferences');
    expect((prisma as any).user.findUnique).toHaveBeenCalledTimes(2);
  });

  it('5. GET /auth/me with expired access token returns 401 TOKEN_EXPIRED (not 500)', async () => {
    server = buildApp().listen(0);

    const res = await request(server!, 'GET', '/auth/me', undefined, cookie('accessToken', makeAccessToken({ expired: true })));

    expect(res.status).toBe(401);
    expect(res.json.success).toBe(false);
    expect(res.json.error.code).toBe('TOKEN_EXPIRED');
  });

  it('5b. GET /auth/me with malformed access token returns 401 (not 500)', async () => {
    server = buildApp().listen(0);

    const res = await request(server!, 'GET', '/auth/me', undefined, cookie('accessToken', 'not-a-real-token'));

    expect(res.status).toBe(401);
    expect(res.json.success).toBe(false);
    expect(['INVALID_TOKEN', 'TOKEN_EXPIRED']).toContain(res.json.error.code);
  });

  it('6. POST /auth/refresh with valid refresh cookie returns 200 and set-cookie', async () => {
    const { prisma } = await import('./config/prisma');
    (prisma as any).refreshToken.findUnique.mockResolvedValue({ id: 'rt-1', token: 'refresh-token-value', userId: 'user-1', revoked: false, expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) });
    (prisma as any).user.findUnique.mockResolvedValue({ id: 'user-1', email: 'test@example.com', role: 'USER' });
    (prisma as any).refreshToken.update.mockResolvedValue(undefined);
    (prisma as any).refreshToken.create.mockResolvedValue(undefined);

    server = buildApp().listen(0);

    const res = await request(server!, 'POST', '/auth/refresh', undefined, cookie('refreshToken', makeRefreshToken()));

    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    const cookies = setCookies(res.headers);
    expect(cookies.length).toBeGreaterThanOrEqual(2);
    expect(cookies.join('; ')).toContain('accessToken=');
    expect(cookies.join('; ')).toContain('refreshToken=');
  });

  it('7. POST /auth/refresh with expired refresh JWT returns 401 INVALID_REFRESH_TOKEN (not 500)', async () => {
    server = buildApp().listen(0);

    const res = await request(server!, 'POST', '/auth/refresh', undefined, cookie('refreshToken', makeRefreshToken({ expired: true })));

    expect(res.status).toBe(401);
    expect(res.json.success).toBe(false);
    expect(res.json.error.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('7b. POST /auth/refresh with malformed refresh JWT returns 401 INVALID_REFRESH_TOKEN (not 500)', async () => {
    server = buildApp().listen(0);

    const res = await request(server!, 'POST', '/auth/refresh', undefined, cookie('refreshToken', 'not-a-real-token'));

    expect(res.status).toBe(401);
    expect(res.json.success).toBe(false);
    expect(res.json.error.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('8. POST /auth/logout returns 200 and clears cookies', async () => {
    const { prisma } = await import('./config/prisma');
    (prisma as any).user.findUnique.mockResolvedValue({ id: 'user-1', email: 'test@example.com', role: 'USER' });
    (prisma as any).refreshToken.updateMany.mockResolvedValue(undefined);

    server = buildApp().listen(0);

    const res = await request(server!, 'POST', '/auth/logout', undefined, {
      Cookie: `accessToken=${makeAccessToken()}; refreshToken=some-refresh-token`,
    });

    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect((prisma as any).refreshToken.updateMany).toHaveBeenCalledTimes(1);
    const cookies = setCookies(res.headers);
    expect(cookies.length).toBeGreaterThanOrEqual(2);
    expect(cookies.join('; ')).toContain('accessToken=');
    expect(cookies.join('; ')).toContain('refreshToken=');
  });
});
