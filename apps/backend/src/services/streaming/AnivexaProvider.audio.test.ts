import { describe, expect, it, vi, beforeEach } from 'vitest';
import { AnivexaProvider } from './AnivexaProvider';

describe('AnivexaProvider audio capability gating', () => {
  let provider: AnivexaProvider;
  let getSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    provider = new AnivexaProvider('http://localhost:4000');
    getSpy = vi.fn();
    (provider as any).client = { get: getSpy };
  });

  it('dub does not call animeonsen', async () => {
    getSpy.mockRejectedValue(new Error('fail'));
    await expect(provider.getEpisodeSources('206949', '1', 'dub')).rejects.toBeTruthy();
    const paths = getSpy.mock.calls.map((c: any[]) => c[0]);
    expect(paths.some((p: string) => p.includes('animeonsen'))).toBe(false);
  });

  it('sub calls animeonsen when earlier providers fail', async () => {
    getSpy.mockImplementation(async (path: string) => {
      if (path.includes('anipm') || path.includes('anizone')) {
        return { data: { streams: [] } };
      }
      if (path.includes('animeonsen')) {
        return { data: { streams: [{ url: 'http://x/s.m3u8', quality: '720p' }] } };
      }
      throw new Error('unexpected');
    });
    const sources = await provider.getEpisodeSources('206949', '1', 'sub');
    expect(sources.length).toBeGreaterThan(0);
    const paths = getSpy.mock.calls.map((c: any[]) => c[0]);
    expect(paths.some((p: string) => p.includes('animeonsen'))).toBe(true);
  });
});
