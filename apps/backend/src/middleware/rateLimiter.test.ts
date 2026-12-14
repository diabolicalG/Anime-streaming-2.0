import express from 'express';
import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  rateLimiter,
  progressRateLimiter,
  isProgressSaveRequest,
} from './rateLimiter';
import { env } from '../config/env';

function fakeReq(method: string, path: string) {
  return { method, path } as any;
}

describe('isProgressSaveRequest', () => {
  it('matches the watch-progress save endpoint only', () => {
    expect(isProgressSaveRequest(fakeReq('POST', '/api/user/history'))).toBe(true);
    expect(isProgressSaveRequest(fakeReq('POST', '/api/user/history/'))).toBe(true);
    expect(isProgressSaveRequest(fakeReq('GET', '/api/user/history'))).toBe(false);
    expect(isProgressSaveRequest(fakeReq('POST', '/api/user/watchlist'))).toBe(false);
    expect(isProgressSaveRequest(fakeReq('POST', '/api/auth/login'))).toBe(false);
  });
});

describe('progress saves do not exhaust the global rate limit', () => {
  let server: http.Server | undefined;

  afterEach(async () => {
    if (server) await new Promise<void>((r) => server!.close(() => r()));
    server = undefined;
  });

  function buildApp() {
    const app = express();
    app.use(rateLimiter);
    const userRouter = express.Router();
    userRouter.use((req: any, _res: any, next: any) => {
      req.user = { userId: 'rate-limit-test-user' };
      next();
    });
    userRouter.post('/history', progressRateLimiter, (_req, res) => {
      res.json({ ok: true });
    });
    userRouter.get('/ping', (_req, res) => res.json({ ok: true }));
    app.use('/api/user', userRouter);
    return app;
  }

  async function request(
    method: string,
    path: string
  ): Promise<{ status: number; headers: http.IncomingHttpHeaders }> {
    const address = server!.address() as { port: number };
    return new Promise((resolve, reject) => {
      const req = http.request(
        { hostname: '127.0.0.1', port: address.port, path, method },
        (res) => {
          res.resume();
          res.on('end', () =>
            resolve({ status: res.statusCode ?? 0, headers: res.headers })
          );
        }
      );
      req.on('error', reject);
      req.end();
    });
  }

  it('global limiter ignores progress saves but still limits other routes', async () => {
    server = buildApp().listen(0);
    await new Promise((r) => server!.once('listening', r));

    const budget = env.RATE_LIMIT_MAX_REQUESTS;

    // Exhaust the global budget with ordinary requests.
    const pingStatuses: number[] = [];
    for (let i = 0; i < budget + 3; i++) {
      pingStatuses.push((await request('GET', '/api/user/ping')).status);
    }
    expect(pingStatuses).toContain(429);

    // Progress saves are exempt from the global limiter, so they still
    // succeed after the global budget is exhausted — governed only by the
    // dedicated per-user limiter (limit header 60/min; real cadence is
    // one save per 15s = 4/min).
    for (let i = 0; i < 3; i++) {
      const res = await request('POST', '/api/user/history');
      expect(res.status).toBe(200);
      expect(res.headers['ratelimit-limit']).toBe('60');
    }
  });
});
