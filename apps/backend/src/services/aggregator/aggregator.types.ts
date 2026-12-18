import type { StreamSource } from '../streaming/Provider';

export type AggregatorStrategy = 'priority' | 'union' | 'first-success' | 'priority-merge';

export interface AggregatorProviderRef {
  id: string;
  name: string;
  protocol: string;
  baseUrl: string;
  authType: string;
  capabilities: string[];
  priority: number;
  enabled: boolean;
}

export interface AggregatorExecuteRequest {
  providerIds?: string[];
  strategy: AggregatorStrategy;
  timeoutMs?: number;
  allowPartial: boolean;
  failover: boolean;
  path: string;
  params: Record<string, unknown>;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface AggregatorSourceInfo {
  provider: string;
  endpoint: string | null;
  status: number;
  latencyMs: number;
  fields: string[];
  error: string | null;
  note: string | null;
}

export interface AggregatorExecuteResponse {
  data?: unknown;
  sources: AggregatorSourceInfo[];
  aggregatedAt: string;
  degraded: boolean;
  errors: Array<{ provider: string; error: string }>;
}

export interface AggregatorStreamResult {
  sources: StreamSource[];
  providerAttribution: Array<{ provider: string; status: number; latencyMs: number; error: string | null }>;
  degraded: boolean;
  errors: Array<{ provider: string; error: string }>;
}

export interface AggregatorServiceError extends Error {
  code: 'AGGREGATOR_UNAVAILABLE' | 'AGGREGATOR_AUTH_FAILED' | 'AGGREGATOR_INVALID_RESPONSE' | 'AGGREGATOR_TIMEOUT' | 'AGGREGATOR_NO_SOURCES';
  statusCode?: number;
  provider?: string;
  details?: unknown;
}

export interface AggregatorServiceConfig {
  baseUrl: string;
  serviceUsername: string;
  servicePassword: string;
  requestTimeoutMs?: number;
  tokenCacheTtlMs?: number;
}
