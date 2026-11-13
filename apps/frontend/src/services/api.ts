import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { useAuthStore } from '../store/useAuthStore';

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:3000',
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
  '/api/auth/me',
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