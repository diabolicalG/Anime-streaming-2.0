import { beforeEach, describe, expect, it, vi } from 'vitest';

// Control env per test; cors.ts reads NODE_ENV / FRONTEND_URL at module load,
// so we reset modules and re-import for each scenario.
const { mockEnv } = vi.hoisted(() => ({
  mockEnv: { NODE_ENV: 'development', FRONTEND_URL: ['http://localhost:5173'] },
}));

vi.mock('./env', () => ({ env: mockEnv }));

type OriginFn = (
  origin: string | undefined,
  cb: (err: Error | null, allow?: boolean) => void
) => void;

async function loadCors(): Promise<{ origin: OriginFn }> {
  const mod = await import('./cors');
  return mod.corsOptions as unknown as { origin: OriginFn };
}

function callOrigin(originFn: OriginFn, origin: string | undefined): Promise<boolean> {
  return new Promise((resolve) => {
    originFn(origin, (err, allow) => resolve(!err && allow === true));
  });
}

describe('corsOptions.origin', () => {
  beforeEach(() => {
    vi.resetModules();
    mockEnv.NODE_ENV = 'development';
    mockEnv.FRONTEND_URL = ['http://localhost:5173'];
  });

  it('allows requests with no Origin (curl / same-origin XHR)', async () => {
    const { origin } = await loadCors();
    expect(await callOrigin(origin, undefined)).toBe(true);
  });

  it('in development, allows an arbitrary origin (LAN/Tailscale phone)', async () => {
    mockEnv.NODE_ENV = 'development';
    const { origin } = await loadCors();
    expect(await callOrigin(origin, 'http://10.20.1.177:5173')).toBe(true);
    expect(await callOrigin(origin, 'http://100.92.17.98:5173')).toBe(true);
  });

  it('in production, allows both configured Tailscale host origins', async () => {
    mockEnv.NODE_ENV = 'production';
    mockEnv.FRONTEND_URL = [
      'http://localhost:5173',
      'http://warren-server.tailcdbe24.ts.net:5173',
      'http://warren-hpprobook4330s.tailcdbe24.ts.net:5173',
    ];
    const { origin } = await loadCors();
    expect(await callOrigin(origin, 'http://warren-server.tailcdbe24.ts.net:5173')).toBe(true);
    expect(await callOrigin(origin, 'http://warren-hpprobook4330s.tailcdbe24.ts.net:5173')).toBe(true);
  });

  it('in production, allows a whitelisted origin', async () => {
    mockEnv.NODE_ENV = 'production';
    const { origin } = await loadCors();
    expect(await callOrigin(origin, 'http://localhost:5173')).toBe(true);
  });

  it('in production, rejects a non-whitelisted origin', async () => {
    mockEnv.NODE_ENV = 'production';
    const { origin } = await loadCors();
    expect(await callOrigin(origin, 'http://10.20.1.177:5173')).toBe(false);
  });
});