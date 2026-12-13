import { AxiosError, type AxiosResponse } from 'axios';
import { describe, expect, it } from 'vitest';
import { getDubUnavailable } from './sourceError';

function makeAxiosError(data: unknown): AxiosError {
  const error = new AxiosError('Request failed with status code 404');
  error.response = {
    data,
    status: 404,
    statusText: 'Not Found',
    headers: {},
    config: {},
  } as unknown as AxiosResponse<unknown>;
  return error;
}

function noSourcesError(details: Record<string, unknown>): AxiosError {
  return makeAxiosError({
    success: false,
    error: { code: 'NO_SOURCES', message: 'No dub sources available', details },
  });
}

describe('getDubUnavailable', () => {
  it('returns availableAudio for a dub NO_SOURCES error', () => {
    expect(
      getDubUnavailable(noSourcesError({ requestedAudio: 'dub', availableAudio: ['sub'] })),
    ).toEqual({ availableAudio: ['sub'] });
  });

  it('defaults availableAudio to an empty array when absent', () => {
    expect(getDubUnavailable(noSourcesError({ requestedAudio: 'dub' }))).toEqual({
      availableAudio: [],
    });
  });

  it('returns null for a different error code', () => {
    const error = makeAxiosError({
      success: false,
      error: { code: 'INTERNAL_SERVER_ERROR', message: 'boom', details: { requestedAudio: 'dub' } },
    });
    expect(getDubUnavailable(error)).toBeNull();
  });

  it('returns null when a different audio mode was requested', () => {
    expect(
      getDubUnavailable(noSourcesError({ requestedAudio: 'sub', availableAudio: ['dub'] })),
    ).toBeNull();
  });

  it('returns null for a non-axios error', () => {
    const plain = {
      response: {
        data: {
          error: { code: 'NO_SOURCES', details: { requestedAudio: 'dub', availableAudio: ['sub'] } },
        },
      },
    };
    expect(getDubUnavailable(plain)).toBeNull();
    expect(getDubUnavailable(new Error('boom'))).toBeNull();
    expect(getDubUnavailable(null)).toBeNull();
  });
});
