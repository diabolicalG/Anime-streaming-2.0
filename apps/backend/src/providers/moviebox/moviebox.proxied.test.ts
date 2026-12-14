import { describe, it, expect, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  allowed: (host: string) => host === 'cdn.example.com',
}));

vi.mock('../../stream/proxy', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../stream/proxy')>();
  return {
    ...orig,
    isHostAllowed: (host: string | undefined) => !!host && hoisted.allowed(host),
    isRefAllowed: () => true,
  };
});

import { withProxiedStreamUrl } from './moviebox.routes';
import { decodeToken, decodeProxyHeaders } from '../../stream/proxy';
import type { MovieboxStream } from './moviebox.types';

function makeStream(overrides: Partial<MovieboxStream> = {}): MovieboxStream {
  return {
    url: 'https://cdn.example.com/video.m3u8?token=xyz',
    quality: '1080p',
    isM3U8: true,
    isHls: true,
    headers: {},
    subtitles: [],
    referrer: 'https://moviebox.example.com/watch',
    referer: 'https://moviebox.example.com/watch',
    sourceLabel: 'MovieBox',
    audio: 'sub',
    cookie: 'session=abc123',
    qualityList: ['1080p'],
    source: 'moviebox',
    detailPath: '1',
    subtitleUrl: null,
    subtitle_url: null,
    streamId: null,
    ...overrides,
  } as MovieboxStream;
}

describe('withProxiedStreamUrl', () => {
  it('wraps allowlisted streams in /api/stream carrying cookie+referer server-side', () => {
    const stream = makeStream();
    const out = withProxiedStreamUrl(stream);
    expect(out.url).toBe(stream.url); // raw url preserved for API compat
    expect(out.proxiedUrl).toBeTruthy();
    const u = new URL(out.proxiedUrl!, 'http://localhost');
    expect(u.pathname).toBe('/api/stream');
    expect(decodeToken(u.searchParams.get('src')!)).toBe(stream.url);
    const bundle = decodeProxyHeaders(u.searchParams.get('ref') ?? undefined);
    expect(bundle.cookie).toBe('session=abc123');
    expect(bundle.referer).toBe('https://moviebox.example.com/watch');
  });

  it('leaves non-allowlisted hosts untouched (allowlist is not loosened)', () => {
    const stream = makeStream({ url: 'https://evil.example.com/video.m3u8' });
    const out = withProxiedStreamUrl(stream);
    expect(out.proxiedUrl).toBeUndefined();
    expect(out.url).toBe(stream.url);
  });
});
