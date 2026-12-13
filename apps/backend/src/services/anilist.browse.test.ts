import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockRequest } = vi.hoisted(() => ({
  mockRequest: vi.fn(),
}));

vi.mock('graphql-request', () => ({
  GraphQLClient: class {
    request = mockRequest;
  },
  gql: (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, s, i) => acc + s + (i > 0 ? String(values[i - 1] ?? '') : ''),
      '',
    ),
}));

import { anilistService } from './anilist';

describe('anilistService.browse seasonYear mapping', () => {
  beforeEach(() => {
    mockRequest.mockReset();
    mockRequest.mockResolvedValue({
      Page: {
        media: [{ id: 1 }],
        pageInfo: { total: 1, currentPage: 1, lastPage: 1, hasNextPage: false, perPage: 20 },
      },
    });
  });

  it('passes year through as seasonYear variable', async () => {
    await anilistService.browse({ genre: 'Action', year: 2024 });

    expect(mockRequest).toHaveBeenCalledTimes(1);
    const variables = mockRequest.mock.calls[0][1];
    expect(variables.seasonYear).toBe(2024);
    expect(variables.genre).toBe('Action');
  });

  it('prefers explicit seasonYear over year', async () => {
    await anilistService.browse({ seasonYear: 2023, year: 2024 });

    const variables = mockRequest.mock.calls[0][1];
    expect(variables.seasonYear).toBe(2023);
  });
});
