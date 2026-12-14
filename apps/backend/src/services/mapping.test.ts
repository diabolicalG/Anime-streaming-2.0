import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { verifyDirectResolve, mappingService } from './mapping';

const resolveProviderId = (id: number) => mappingService.resolveProviderId(id);
import { anilistService } from './anilist';
import { providerRegistry } from './streaming';

function fakeProvider(name: string, getAnimeInfo: () => Promise<any>) {
  return { name, getAnimeInfo } as any;
}

function stubAnilistDetail(titles: { romaji: string; english?: string; native?: string; synonyms?: string[] }) {
  return vi.spyOn(anilistService, 'getDetail').mockResolvedValue({
    media: { title: titles, synonyms: titles.synonyms ?? [] },
  } as any);
}

describe('verifyDirectResolve title matching', () => {
  let detailSpy: any;

  afterEach(() => {
    detailSpy?.mockRestore();
    vi.restoreAllMocks();
  });

  it('verifies suffix-variant titles via token containment (not exact equality)', async () => {
    detailSpy = stubAnilistDetail({ romaji: 'Shingeki no Kyojin 3', native: '進撃の巨人' });
    const provider = fakeProvider('miruro', async () => ({
      title: 'Shingeki no Kyojin Season 3',
    }));
    await expect(verifyDirectResolve(provider, 424242)).resolves.toBe('verified');
  });

  it('verifies exact normalized titles', async () => {
    detailSpy = stubAnilistDetail({ romaji: 'One Piece!', native: 'ワンピース' });
    const provider = fakeProvider('miruro', async () => ({ title: 'one piece' }));
    await expect(verifyDirectResolve(provider, 424242)).resolves.toBe('verified');
  });

  it('rejects when the provider title is a different anime', async () => {
    detailSpy = stubAnilistDetail({ romaji: 'One Piece', native: 'ワンピース' });
    const provider = fakeProvider('miruro', async () => ({ title: 'Naruto Shippuden' }));
    await expect(verifyDirectResolve(provider, 424242)).resolves.toBe('rejected');
  });

  it('returns unknown (not verified) when getAnimeInfo throws', async () => {
    stubAnilistDetail({ romaji: 'One Piece', native: 'ワンピース' });
    const provider = fakeProvider('anivexa', async () => {
      throw new Error('AnivexaProvider does not provide anime info');
    });
    await expect(verifyDirectResolve(provider, 424242)).resolves.toBe('unknown');
  });

  it('returns unknown when AniList detail cannot be fetched', async () => {
    detailSpy = vi.spyOn(anilistService, 'getDetail').mockRejectedValue(new Error('upstream down'));
    const provider = fakeProvider('miruro', async () => ({ title: 'One Piece' }));
    await expect(verifyDirectResolve(provider, 424242)).resolves.toBe('unknown');
  });
});

describe('verifyDirectResolve rejects sequels, movies and other seasons', () => {
  let detailSpy: any;

  afterEach(() => {
    detailSpy?.mockRestore();
    vi.restoreAllMocks();
  });

  const cases: Array<{
    name: string;
    providerTitle: string;
    anilistRomaji: string;
  }> = [
    {
      name: 'sequel provider title vs base entry (Naruto Shippuden != Naruto)',
      providerTitle: 'Naruto Shippuden',
      anilistRomaji: 'Naruto',
    },
    {
      name: 'base provider title vs sequel entry (Naruto != Naruto Shippuden)',
      providerTitle: 'Naruto',
      anilistRomaji: 'Naruto Shippuden',
    },
    {
      name: 'later season provider title vs season 1 entry',
      providerTitle: 'Shingeki no Kyojin Season 3',
      anilistRomaji: 'Shingeki no Kyojin',
    },
    {
      name: 'season 1 provider title vs season 3 entry',
      providerTitle: 'Shingeki no Kyojin',
      anilistRomaji: 'Shingeki no Kyojin 3',
    },
    {
      name: 'different season number with near-identical title',
      providerTitle: 'Shingeki no Kyojin 2',
      anilistRomaji: 'Shingeki no Kyojin 3',
    },
    {
      name: 'movie provider title vs series entry',
      providerTitle: 'One Piece Film: Red',
      anilistRomaji: 'One Piece',
    },
    {
      name: 'series provider title vs movie entry',
      providerTitle: 'One Piece',
      anilistRomaji: 'One Piece Film: Red',
    },
  ];

  for (const c of cases) {
    it(`rejects: ${c.name}`, async () => {
      detailSpy = stubAnilistDetail({ romaji: c.anilistRomaji, native: 'ネイティブ' });
      const provider = fakeProvider('miruro', async () => ({ title: c.providerTitle }));
      await expect(verifyDirectResolve(provider, 424242)).resolves.toBe('rejected');
    });
  }

  it('still verifies season-word variant when the season number matches', async () => {
    detailSpy = stubAnilistDetail({ romaji: 'Shingeki no Kyojin 3', native: '進撃の巨人' });
    const provider = fakeProvider('miruro', async () => ({
      title: 'Shingeki no Kyojin Season 3',
    }));
    await expect(verifyDirectResolve(provider, 424242)).resolves.toBe('verified');
  });

  it('still verifies exact titles', async () => {
    detailSpy = stubAnilistDetail({ romaji: 'Naruto', native: 'ナルト' });
    const provider = fakeProvider('miruro', async () => ({ title: 'Naruto' }));
    await expect(verifyDirectResolve(provider, 424242)).resolves.toBe('verified');
  });
});

describe('resolveProviderId direct-resolve preference', () => {
  let providersSpy: any;
  let detailSpy: any;

  afterEach(() => {
    providersSpy?.mockRestore();
    detailSpy?.mockRestore();
    vi.restoreAllMocks();
  });

  it('prefers a title-verified provider over an unverifiable one', async () => {
    detailSpy = stubAnilistDetail({ romaji: 'One Piece', native: 'ワンピース' });
    const anivexa = fakeProvider('anivexa', async () => {
      throw new Error('no info');
    });
    const miruro = fakeProvider('miruro', async () => ({ title: 'One Piece' }));
    providersSpy = vi.spyOn(providerRegistry, 'getAllProviders').mockReturnValue([anivexa, miruro] as any);

    const resolved = await resolveProviderId(424243);
    expect(resolved).toEqual({ providerId: '424243', providerName: 'miruro' });
  });

  it('falls back to the unverifiable candidate when nothing can be verified', async () => {
    detailSpy = stubAnilistDetail({ romaji: 'One Piece', native: 'ワンピース' });
    const anivexa = fakeProvider('anivexa', async () => {
      throw new Error('no info');
    });
    const miruro = fakeProvider('miruro', async () => {
      throw new Error('upstream down');
    });
    providersSpy = vi.spyOn(providerRegistry, 'getAllProviders').mockReturnValue([anivexa, miruro] as any);

    const resolved = await resolveProviderId(424244);
    expect(resolved).toEqual({ providerId: '424244', providerName: 'anivexa' });
  });
});
