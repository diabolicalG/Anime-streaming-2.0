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

import { anilistApi } from './anilist';

describe('anilistApi.detail', () => {
  beforeEach(() => {
    mockRequest.mockReset();
  });

  it('calls request with {id: 21} variables and returns {media} passthrough', async () => {
    const media = { id: 21, title: { romaji: 'One Piece' } };
    mockRequest.mockResolvedValue({ Media: media });

    const result = await anilistApi.detail(21);

    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(mockRequest.mock.calls[0][1]).toEqual({ id: 21 });
    expect(result).toEqual({ media });
  });
});
