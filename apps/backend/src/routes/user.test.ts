import express from 'express';
import 'express-async-errors';
import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../middleware/errorHandler';

const historyStore: Array<Record<string, unknown>> = [];
const watchlistStore: Array<Record<string, unknown>> = [];

vi.mock('../middleware/auth', () => ({
  authMiddleware: (req: any, _res: any, next: any) => {
    req.user = { userId: 'user-1', email: 'test@example.com', role: 'USER', type: 'access' };
    next();
  },
}));

vi.mock('../config/prisma', () => ({
  prisma: {
    watchHistory: {
      findFirst: vi.fn(async (args: any) =>
        historyStore.find((item) =>
          item.userId === args.where.userId &&
          item.animeId === args.where.animeId &&
          item.episodeNumber === args.where.episodeNumber,
        ) ?? null,
      ),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const key = where.userId_animeId_episodeNumber ?? where;
        const existing = historyStore.find((item) =>
          item.userId === key.userId &&
          item.animeId === key.animeId &&
          item.episodeNumber === key.episodeNumber,
        );
        if (existing) {
          Object.assign(existing, update, { updatedAt: new Date() });
          return existing;
        }
        const item = {
          id: `history-${historyStore.length + 1}`,
          ...create,
          watchedAt: new Date(),
          updatedAt: new Date(),
        };
        historyStore.push(item);
        return item;
      }),
      create: vi.fn(async ({ data }: any) => {
        const item = {
          id: `history-${historyStore.length + 1}`,
          ...data,
          watchedAt: new Date(),
          updatedAt: new Date(),
        };
        historyStore.push(item);
        return item;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const item = historyStore.find((entry) => entry.id === where.id)!;
        Object.assign(item, data, { updatedAt: new Date() });
        return item;
      }),
      findMany: vi.fn(async () => historyStore),
    },
    watchlistItem: {
      findFirst: vi.fn(async ({ where }: any) =>
        watchlistStore.find((item) => item.userId === where.userId && item.animeId === where.animeId) ?? null,
      ),
      delete: vi.fn(async ({ where }: any) => {
        const idx = watchlistStore.findIndex((item) => item.id === where.id);
        if (idx === -1) return null;
        return watchlistStore.splice(idx, 1)[0];
      }),
    },
    userPreferences: {
      upsert: vi.fn(async ({ create, update }: any) => ({
        userId: create.userId,
        theme: null,
        autoPlayNext: null,
        skipIntro: null,
        subtitleLang: null,
        videoQuality: null,
        audioPreference: null,
        ...create,
        ...update,
      })),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: 'prefs-1', ...data })),
    },
  },
}));

import router from './user';

function request(server: http.Server, method: string, path: string, body?: unknown) {
  return new Promise<{ status: number; json: any }>((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('server not listening');
    const req = http.request({
      hostname: '127.0.0.1',
      port: address.port,
      path,
      method,
      headers: payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : undefined,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('watch history API', () => {
  let server: http.Server | undefined;

  afterEach(async () => {
    historyStore.length = 0;
    watchlistStore.length = 0;
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it('creates, updates, and reads episode history', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/user', router);
    server = app.listen(0);

    const first = await request(server, 'POST', '/api/user/history', {
      animeId: 123,
      episode: 4,
      position: 91.8,
      completed: false,
    });
    expect(first.status).toBe(200);
    expect(first.json.data.position).toBe(91);

    const second = await request(server, 'POST', '/api/user/history', {
      animeId: 123,
      episode: 4,
      position: 600,
      completed: true,
    });
    expect(second.status).toBe(200);
    expect(second.json.data.position).toBe(600);
    expect(second.json.data.completed).toBe(true);

    const list = await request(server, 'GET', '/api/user/history?animeId=123&episode=4');
    expect(list.status).toBe(200);
    expect(list.json.data).toHaveLength(1);
    expect(list.json.data[0].completed).toBe(true);
  });

  it('posts history and upserts with the compound userId/animeId/episodeNumber where clause', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/user', router);
    server = app.listen(0);

    const { prisma } = await import('../config/prisma');
    const upsert = (prisma as any).watchHistory.upsert as ReturnType<typeof vi.fn>;
    upsert.mockClear();

    const res = await request(server, 'POST', '/api/user/history', {
      animeId: 123,
      episode: 4,
      position: 90.5,
    });

    expect(res.status).toBe(200);
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0][0].where).toEqual({
      userId_animeId_episodeNumber: { userId: 'user-1', animeId: 123, episodeNumber: 4 },
    });
  });
});

describe('user preferences audioPreference', () => {
  let server: http.Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  function startApp() {
    const app = express();
    app.use(express.json());
    app.use('/api/user', router);
    app.use(errorHandler);
    server = app.listen(0);
    return server;
  }

  it('accepts a valid audioPreference and upserts it', async () => {
    startApp();
    const { prisma } = await import('../config/prisma');
    const upsert = (prisma as any).userPreferences.upsert as ReturnType<typeof vi.fn>;
    upsert.mockClear();

    const res = await request(server!, 'PATCH', '/api/user/preferences', {
      audioPreference: 'dub',
    });

    expect(res.status).toBe(200);
    expect(res.json.data.audioPreference).toBe('dub');
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0][0].update).toEqual({ audioPreference: 'dub' });
  });

  it('rejects an invalid audioPreference with 400 before upsert', async () => {
    startApp();
    const { prisma } = await import('../config/prisma');
    const upsert = (prisma as any).userPreferences.upsert as ReturnType<typeof vi.fn>;
    upsert.mockClear();

    const res = await request(server!, 'PATCH', '/api/user/preferences', {
      audioPreference: 'surround',
    });

    expect(res.status).toBe(400);
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe('watchlist delete', () => {
  let server: http.Server | undefined;

  afterEach(async () => {
    watchlistStore.length = 0;
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it('removes a watchlist item and returns removed:true with animeId', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/user', router);
    app.use(errorHandler);
    server = app.listen(0);

    const { prisma } = await import('../config/prisma');
    const findFirst = (prisma as any).watchlistItem.findFirst as ReturnType<typeof vi.fn>;
    const del = (prisma as any).watchlistItem.delete as ReturnType<typeof vi.fn>;
    findFirst.mockClear();
    del.mockClear();

    watchlistStore.push({ id: 'wl-1', userId: 'user-1', animeId: 123, status: 'WATCHING' });

    const res = await request(server!, 'DELETE', '/api/user/watchlist/123');

    expect(res.status).toBe(200);
    expect(res.json.success).toBe(true);
    expect(res.json.data).toEqual({ removed: true, animeId: 123 });
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findFirst.mock.calls[0][0].where).toEqual({ userId: 'user-1', animeId: 123 });
    expect(del).toHaveBeenCalledTimes(1);
    expect(del.mock.calls[0][0].where).toEqual({ id: 'wl-1' });
    expect(watchlistStore).toHaveLength(0);
  });

  it('returns removed:false when no watchlist item exists', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/user', router);
    app.use(errorHandler);
    server = app.listen(0);

    const { prisma } = await import('../config/prisma');
    const findFirst = (prisma as any).watchlistItem.findFirst as ReturnType<typeof vi.fn>;
    const del = (prisma as any).watchlistItem.delete as ReturnType<typeof vi.fn>;
    findFirst.mockClear();
    del.mockClear();

    findFirst.mockResolvedValue(null);

    const res = await request(server!, 'DELETE', '/api/user/watchlist/999');

    expect(res.status).toBe(200);
    expect(res.json.data).toEqual({ removed: false, animeId: 999 });
    expect(del).not.toHaveBeenCalled();
  });
});
