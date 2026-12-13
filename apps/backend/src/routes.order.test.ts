import { describe, expect, it, vi } from 'vitest';

vi.mock('./config/prisma', () => ({
  prisma: {},
}));

import router from './routes';

describe('anime route ordering', () => {
  // Express 4: each registered route is a layer with `route.path`.
  const stack = (router as unknown as { stack: Array<{ route?: { path?: string } }> }).stack;
  const paths = stack
    .filter((layer) => typeof layer.route?.path === 'string')
    .map((layer) => layer.route!.path as string);

  it('registers /anime/seasonal and /anime/browse before /anime/:id', () => {
    const seasonalIdx = paths.indexOf('/anime/seasonal');
    const browseIdx = paths.indexOf('/anime/browse');
    const idIdx = paths.indexOf('/anime/:id');

    expect(seasonalIdx).toBeGreaterThan(-1);
    expect(browseIdx).toBeGreaterThan(-1);
    expect(idIdx).toBeGreaterThan(-1);
    expect(seasonalIdx).toBeLessThan(idIdx);
    expect(browseIdx).toBeLessThan(idIdx);
  });
});
