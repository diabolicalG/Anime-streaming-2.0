import 'express-async-errors';
import express from 'express';
import http from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  aggregatorUrl: undefined as string | undefined,
}));

vi.mock('../config/env', () => ({
  env: {
    get AGGREGATOR_URL() {
      return hoisted.aggregatorUrl;
    },
  },
}));

import router from './aggregator';

function startServer(): Promise<{ server: http.Server; url: string }> {
  const app = express();
  app.use('/aggregator', router);
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

function getJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => resolve(JSON.parse(data)));
      })
      .on('error', reject);
  });
}

describe('aggregator status route', () => {
  let server: http.Server;
  let base: string;

  beforeEach(async () => {
    vi.stubGlobal('fetch', vi.fn());
    ({ server, url: base } = await startServer());
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('reports disabled when AGGREGATOR_URL is unset', async () => {
    hoisted.aggregatorUrl = undefined;
    const body = await getJson(`${base}/aggregator/status`);
    expect(body).toEqual({ success: true, data: { enabled: false } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports reachable with upstream service name', async () => {
    hoisted.aggregatorUrl = 'http://aggregator.test:8006';
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ service: 'api-aggregator', port: 8006, status: 'ok' }),
    } as any);
    const body = await getJson(`${base}/aggregator/status`);
    expect(body.data.enabled).toBe(true);
    expect(body.data.reachable).toBe(true);
    expect(body.data.status).toBe(200);
    expect(body.data.service).toBe('api-aggregator');
    expect(fetch).toHaveBeenCalledWith('http://aggregator.test:8006/', expect.anything());
  });

  it('reports unreachable (not error) when aggregator is down', async () => {
    hoisted.aggregatorUrl = 'http://aggregator.test:8006';
    const timeoutError = new Error('timed out');
    timeoutError.name = 'TimeoutError';
    vi.mocked(fetch).mockRejectedValue(timeoutError);
    const body = await getJson(`${base}/aggregator/status`);
    expect(body.data.enabled).toBe(true);
    expect(body.data.reachable).toBe(false);
    expect(body.data.error).toBe('TimeoutError');
  });
});
