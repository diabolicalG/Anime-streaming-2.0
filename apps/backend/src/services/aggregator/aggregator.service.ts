import type {
  AggregatorExecuteRequest,
  AggregatorExecuteResponse,
  AggregatorServiceConfig,
  AggregatorServiceError,
  AggregatorStreamResult,
  AggregatorStrategy,
} from './aggregator.types';
import {
  AGGREGATOR_DEFAULT_TIMEOUT_MS,
  AGGREGATOR_MAX_TIMEOUT_MS,
  AGGREGATOR_MIN_TIMEOUT_MS,
  validateAggregatorRequest,
  validateAggregatorResponse,
} from './aggregator.validation';
import type { StreamSource } from '../streaming/Provider';

const TOKEN_REFRESH_MARGIN_MS = 60_000;

class AggregatorServiceErrorImpl extends Error implements AggregatorServiceError {
  code: AggregatorServiceError['code'];
  statusCode?: number;
  provider?: string;
  details?: unknown;

  constructor(
    code: AggregatorServiceError['code'],
    message: string,
    opts?: { statusCode?: number; provider?: string; details?: unknown; cause?: unknown },
  ) {
    super(message, { cause: opts?.cause });
    this.name = 'AggregatorServiceError';
    this.code = code;
    this.statusCode = opts?.statusCode;
    this.provider = opts?.provider;
    this.details = opts?.details;
  }
}

export class AggregatorService {
  private config: AggregatorServiceConfig;
  private accessToken: string | null = null;
  private tokenExpiresAt: number | null = null;
  private loginPromise: Promise<void> | null = null;

  constructor(config: AggregatorServiceConfig) {
    this.config = { ...config };
    if (this.config.requestTimeoutMs === undefined) {
      this.config.requestTimeoutMs = AGGREGATOR_DEFAULT_TIMEOUT_MS;
    }
    if (this.config.tokenCacheTtlMs === undefined) {
      this.config.tokenCacheTtlMs = 10 * 60 * 1000;
    }
  }

  isConfigured(): boolean {
    return Boolean(this.config.baseUrl && this.config.serviceUsername && this.config.servicePassword);
  }

  private baseUrl(): string {
    return this.config.baseUrl.replace(/\/+$/, '');
  }

  private async ensureToken(): Promise<void> {
    const now = Date.now();
    if (this.accessToken && this.tokenExpiresAt && now < this.tokenExpiresAt - TOKEN_REFRESH_MARGIN_MS) {
      return;
    }
    if (this.loginPromise) {
      await this.loginPromise;
      return;
    }
    this.loginPromise = this._login();
    try {
      await this.loginPromise;
    } finally {
      this.loginPromise = null;
    }
  }

  private async _login(): Promise<void> {
    const res = await fetch(`${this.baseUrl()}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: this.config.serviceUsername,
        password: this.config.servicePassword,
      }),
      signal: AbortSignal.timeout(this.config.requestTimeoutMs!),
    });

    if (!res.ok) {
      throw new AggregatorServiceErrorImpl(
        'AGGREGATOR_AUTH_FAILED',
        `Aggregator authentication failed: HTTP ${res.status}`,
        { statusCode: res.status },
      );
    }

    const body = (await res.json().catch(() => ({}))) as { accessToken?: string; refreshToken?: string };
    if (!body.accessToken) {
      throw new AggregatorServiceErrorImpl(
        'AGGREGATOR_AUTH_FAILED',
        'Aggregator authentication response missing accessToken',
      );
    }

    this.accessToken = body.accessToken;
    this.tokenExpiresAt = Date.now() + this.config.tokenCacheTtlMs!;
  }

  private authHeaders(): HeadersInit {
    return {
      'Content-Type': 'application/json',
      ...(this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}),
    };
  }

  async execute(request: AggregatorExecuteRequest): Promise<AggregatorExecuteResponse> {
    if (!this.isConfigured()) {
      throw new AggregatorServiceErrorImpl('AGGREGATOR_UNAVAILABLE', 'Aggregator service is not configured');
    }

    const validated = validateAggregatorRequest(request);
    const timeoutMs = Math.min(
      Math.max(validated.timeoutMs ?? AGGREGATOR_DEFAULT_TIMEOUT_MS, AGGREGATOR_MIN_TIMEOUT_MS),
      AGGREGATOR_MAX_TIMEOUT_MS,
    );

    let tokenError: unknown = null;
    try {
      await this.ensureToken();
    } catch (err) {
      if (err instanceof AggregatorServiceErrorImpl) {
        throw err;
      }
      if (err instanceof Error && err.name === 'AbortError') {
        tokenError = new AggregatorServiceErrorImpl(
          'AGGREGATOR_TIMEOUT',
          `Aggregator authentication timed out after ${this.config.requestTimeoutMs}ms`,
          { cause: err },
        );
      } else if (err instanceof TypeError && err.message.includes('fetch')) {
        tokenError = new AggregatorServiceErrorImpl(
          'AGGREGATOR_UNAVAILABLE',
          `Aggregator unreachable at ${this.config.baseUrl}`,
          { cause: err },
        );
      } else {
        tokenError = err;
      }
    }
    if (tokenError) throw tokenError;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(`${this.baseUrl()}/api/aggregate`, {
          method: 'POST',
          headers: this.authHeaders(),
          body: JSON.stringify({
            ...validated,
            timeoutMs,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (res.status === 401 && attempt === 0) {
          this.accessToken = null;
          this.tokenExpiresAt = null;
          await this.ensureToken();
          continue;
        }

        if (!res.ok) {
          throw new AggregatorServiceErrorImpl(
            'AGGREGATOR_UNAVAILABLE',
            `Aggregator returned HTTP ${res.status}`,
            { statusCode: res.status },
          );
        }

        const raw = (await res.json().catch(() => ({}))) as unknown;
        const validatedResponse = validateAggregatorResponse(raw);
        return validatedResponse;
      } catch (err) {
        if (err instanceof AggregatorServiceErrorImpl) {
          throw err;
        }
        if (err instanceof Error && err.name === 'AbortError') {
          throw new AggregatorServiceErrorImpl(
            'AGGREGATOR_TIMEOUT',
            `Aggregator request timed out after ${timeoutMs}ms`,
            { cause: err },
          );
        }
        if (err instanceof TypeError && err.message.includes('fetch')) {
          throw new AggregatorServiceErrorImpl(
            'AGGREGATOR_UNAVAILABLE',
            `Aggregator unreachable at ${this.config.baseUrl}`,
            { cause: err },
          );
        }
        throw err;
      }
    }

    throw new AggregatorServiceErrorImpl(
      'AGGREGATOR_UNAVAILABLE',
      'Aggregator request failed after retries',
    );
  }

  async resolveEpisodeSources(
    anilistId: number,
    episode: number,
    audio: 'sub' | 'dub' | undefined,
    providerIds: string[],
  ): Promise<AggregatorStreamResult> {
    const strategy: AggregatorStrategy = 'first-success';
    const path = `/api/anime/anilist/${anilistId}/episodes/${episode}/sources`;
    const params: Record<string, unknown> = { audio } as Record<string, unknown>;

    let response: AggregatorExecuteResponse;
    try {
      response = await this.execute({
        providerIds,
        strategy,
        path,
        params,
        allowPartial: true,
        failover: false,
        timeoutMs: this.config.requestTimeoutMs,
      });
    } catch (err) {
      const aggErr = err as AggregatorServiceError;
      return {
        sources: [],
        providerAttribution: [],
        degraded: true,
        errors: aggErr.provider
          ? [{ provider: aggErr.provider, error: aggErr.message }]
          : [{ provider: '', error: aggErr.message }],
      };
    }

    const sources: StreamSource[] = [];
    const providerAttribution: AggregatorStreamResult['providerAttribution'] = [];
    const errors: AggregatorStreamResult['errors'] = [];

    for (const src of response.sources) {
      providerAttribution.push({
        provider: src.provider,
        status: src.status,
        latencyMs: src.latencyMs,
        error: src.error,
      });
      if (src.error) {
        errors.push({ provider: src.provider, error: src.error });
      }
    }

    if (response.data && Array.isArray(response.data)) {
      for (const item of response.data as unknown[]) {
        if (item && typeof item === 'object' && typeof (item as { url?: unknown }).url === 'string') {
          const src = item as { url: string; quality?: string; isM3U8?: boolean; isEmbed?: boolean; headers?: Record<string, string>; subtitles?: unknown[]; referrer?: string; sourceLabel?: string; audio?: 'sub' | 'dub' };
          sources.push({
            url: src.url,
            quality: src.quality ?? 'unknown',
            isM3U8: Boolean(src.isM3U8),
            isEmbed: src.isEmbed,
            headers: src.headers,
            subtitles: src.subtitles as StreamSource['subtitles'],
            referrer: src.referrer,
            sourceLabel: src.sourceLabel,
            audio: src.audio,
          });
        }
      }
    }

    return {
      sources,
      providerAttribution,
      degraded: response.degraded,
      errors,
    };
  }
}
