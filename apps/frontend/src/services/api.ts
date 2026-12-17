import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { useAuthStore } from '../store/useAuthStore';

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1']);

function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname.toLowerCase());
}

/**
 * Resolve the API base URL.
 *
 * Development normally leaves VITE_API_URL empty so requests stay same-origin
 * and Vite proxies /api to the backend running on the host. That is essential
 * when the page is opened through a Tailscale hostname: an absolute
 * http://localhost:3000 URL would point back at the viewer's own device.
 * As a safeguard, loopback API URLs are ignored on non-loopback page hosts.
 */
export function resolveApiBaseUrl(
  configuredUrl = import.meta.env.VITE_API_URL,
  pageHostname = typeof window !== 'undefined' ? window.location.hostname : '',
): string {
  const value = configuredUrl?.trim();
  if (!value) return '';

  try {
    const url = new URL(value, 'http://localhost');
    if (isLoopbackHostname(url.hostname) && pageHostname && !isLoopbackHostname(pageHostname)) {
      return '';
    }
    return value.replace(/\/$/, '');
  } catch {
    return value;
  }
}

export const API_BASE_URL = resolveApiBaseUrl();

export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 30000,
  headers: { 'Content-Type': 'application/json' },
});

// Strip Content-Type for FormData so the browser sets the multipart boundary
api.interceptors.request.use((config) => {
  if (config.data instanceof FormData) {
    delete config.headers['Content-Type'];
  }
  return config;
});

const AUTH_BYPASS_PATHS = [
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/logout',
  '/api/auth/refresh',
];

const shouldBypassRefresh = (url?: string) =>
  !!url && AUTH_BYPASS_PATHS.some((p) => url.includes(p));

let isRefreshing = false;
let failedQueue: Array<{
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}> = [];

const processQueue = (error: AxiosError | null) => {
  failedQueue.forEach(({ resolve, reject }) => {
    if (error) reject(error);
    else resolve(null);
  });
  failedQueue.length = 0;
};

const redirectToLogin = () => {
  const { pathname, search } = window.location;
  if (pathname === '/login') return;
  const from = encodeURIComponent(pathname + search);
  window.location.href = `/login?from=${from}`;
};

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as
      | (InternalAxiosRequestConfig & { _retry?: boolean })
      | undefined;

    if (!originalRequest) return Promise.reject(error);

    const status = error.response?.status;

    // Never try to refresh the refresh endpoint, or auth-bootstrap endpoints.
    if (status === 401 && !shouldBypassRefresh(originalRequest.url) && !originalRequest._retry) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        }).then(() => api(originalRequest));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        await api.post('/api/auth/refresh');

        // Refresh succeeded — queued requests can proceed.
        processQueue(null);

        // Sync the auth store so UI reflects the new session.
        try {
          await useAuthStore.getState().fetchMe();
        } catch {
          // If fetchMe fails after a successful refresh, treat as logged out.
          useAuthStore.getState().clear();
        }

        return api(originalRequest);
      } catch (refreshError) {
        processQueue(refreshError as AxiosError);
        useAuthStore.getState().clear();
        redirectToLogin();
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);

/* ------------------------------------------------------------------ */
/* Comments                                                           */
/* ------------------------------------------------------------------ */

export interface Comment {
  id: string;
  userId: string;
  animeId: number;
  episodeNumber: number | null;
  content: string;
  createdAt: string;
  updatedAt: string;
  user: {
    id: string;
    username: string;
    avatarUrl: string | null;
  };
}

export interface CommentsResponse {
  success: true;
  data: {
    comments: Comment[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface CreateCommentRequest {
  content: string;
  episodeNumber?: number;
}

export interface CreateCommentResponse {
  success: true;
  data: Comment;
}

/** List comments for an anime. */
export async function listComments(animeId: number, page = 1, limit = 20) {
  const res = await api.get<CommentsResponse>(`/api/anime/${animeId}/comments`, {
    params: { page, limit },
  });
  return res.data.data;
}

/** Create a comment on an anime (requires auth). */
export async function createComment(animeId: number, input: CreateCommentRequest) {
  const res = await api.post<CreateCommentResponse>(`/api/anime/${animeId}/comments`, input);
  return res.data.data;
}

/* ------------------------------------------------------------------ */
/* Popularity                                                         */
/* ------------------------------------------------------------------ */

export type PopularityWindow = 'day' | 'week' | 'month' | 'all';

export interface PopularAnimeItem {
  id: number;
  anilistId: number;
  title: string;
  image: string | null;
  viewCount: number;
  viewCountInWindow: number;
}

export interface PopularResponse {
  success: true;
  data: {
    items: PopularAnimeItem[];
    total: number;
    page: number;
    perPage: number;
    totalPages: number;
    window: PopularityWindow;
  };
}

/** Fetch time-windowed popular anime. */
export async function fetchPopular(window: PopularityWindow = 'all', page = 1, perPage = 20) {
  const res = await api.get<PopularResponse>('/api/anime/popular', {
    params: { window, page, perPage },
  });
  return res.data.data;
}

/* ------------------------------------------------------------------ */
/* API Aggregator                                                     */
/* ------------------------------------------------------------------ */

export interface AggregatorStatus {
  enabled: boolean;
  reachable: boolean;
  status: number | null;
  latencyMs: number | null;
  service: string | null;
  error: string | null;
}

export interface AggregatorStatusResponse {
  success: true;
  data: AggregatorStatus;
}

/** Fetch aggregator health/status via the backend proxy (auth-gated). */
export async function fetchAggregatorStatus(): Promise<AggregatorStatus> {
  const res = await api.get<AggregatorStatusResponse>('/api/aggregator/status');
  return res.data.data;
}