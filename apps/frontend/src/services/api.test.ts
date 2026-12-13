import { describe, expect, it, vi } from 'vitest';

vi.mock('../store/useAuthStore', () => ({
  useAuthStore: {
    getState: vi.fn(() => ({ fetchMe: vi.fn(), clear: vi.fn() })),
  },
}));

import { resolveApiBaseUrl } from './api';

describe('resolveApiBaseUrl', () => {
  it('uses same-origin API requests when no API URL is configured', () => {
    expect(resolveApiBaseUrl('', 'warren-server.tailcdbe24.ts.net')).toBe('');
    expect(resolveApiBaseUrl(undefined, 'warren-hpprobook4330s.tailcdbe24.ts.net')).toBe('');
  });

  it('ignores a loopback API URL when the page is served from a Tailscale host', () => {
    expect(resolveApiBaseUrl('http://localhost:3000/', 'warren-server.tailcdbe24.ts.net')).toBe('');
    expect(resolveApiBaseUrl('http://127.0.0.1:3000', 'warren-hpprobook4330s.tailcdbe24.ts.net')).toBe('');
  });

  it('preserves loopback API URLs for local development', () => {
    expect(resolveApiBaseUrl('http://localhost:3000/', 'localhost')).toBe('http://localhost:3000');
  });

  it('preserves an explicitly remote API URL', () => {
    expect(resolveApiBaseUrl('https://api.example.com/', 'warren-server.tailcdbe24.ts.net')).toBe(
      'https://api.example.com',
    );
  });
});
