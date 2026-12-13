import axios from 'axios';

export function getDubUnavailable(error: unknown): { availableAudio: string[] } | null {
  if (!axios.isAxiosError(error)) return null;

  const data: unknown = error.response?.data;
  if (typeof data !== 'object' || data === null) return null;

  const errorBody: unknown = (data as { error?: unknown }).error;
  if (typeof errorBody !== 'object' || errorBody === null) return null;

  const { code, details } = errorBody as { code?: unknown; details?: unknown };
  if (code !== 'NO_SOURCES') return null;
  if (typeof details !== 'object' || details === null) return null;

  const { requestedAudio, availableAudio } = details as {
    requestedAudio?: unknown;
    availableAudio?: unknown;
  };
  if (requestedAudio !== 'dub') return null;

  return {
    availableAudio: Array.isArray(availableAudio)
      ? availableAudio.filter((a): a is string => typeof a === 'string')
      : [],
  };
}
