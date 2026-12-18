import { z } from 'zod';
import type { AggregatorStrategy, AggregatorExecuteRequest } from './aggregator.types';

export const AggregatorStrategySchema = z.enum(['priority', 'union', 'first-success', 'priority-merge']);

export const AggregatorExecuteRequestSchema = z.object({
  providerIds: z.array(z.string().min(1)).optional(),
  strategy: AggregatorStrategySchema.optional(),
  timeoutMs: z.coerce.number().int().positive().max(300000).optional(),
  allowPartial: z.boolean().optional(),
  failover: z.boolean().optional(),
  path: z.string().min(1).max(2000).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  method: z.enum(['GET', 'POST', 'PUT', 'DELETE', 'PATCH']).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.unknown().optional(),
});

export const AggregatorSourceInfoSchema = z.object({
  provider: z.string(),
  endpoint: z.string().nullable(),
  status: z.number().int().nonnegative(),
  latencyMs: z.number().nonnegative(),
  fields: z.array(z.string()),
  error: z.string().nullable(),
  note: z.string().nullable(),
});

export const AggregatorExecuteResponseSchema = z.object({
  data: z.unknown(),
  sources: z.array(AggregatorSourceInfoSchema),
  aggregatedAt: z.string().datetime(),
  degraded: z.boolean(),
  errors: z.array(z.object({ provider: z.string(), error: z.string() })),
});

export type ValidatedAggregatorRequest = AggregatorExecuteRequest;
export type ValidatedAggregatorResponse = z.infer<typeof AggregatorExecuteResponseSchema>;

export function validateAggregatorRequest(input: unknown): AggregatorExecuteRequest {
  const parsed = AggregatorExecuteRequestSchema.parse(input);
  return {
    providerIds: parsed.providerIds,
    strategy: (parsed.strategy ?? 'priority') as AggregatorStrategy,
    timeoutMs: parsed.timeoutMs,
    allowPartial: parsed.allowPartial ?? true,
    failover: parsed.failover ?? false,
    path: parsed.path ?? '/',
    params: parsed.params ?? {},
    method: (parsed.method ?? 'GET') as 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
    headers: parsed.headers,
    body: parsed.body,
  };
}

export function validateAggregatorResponse(input: unknown): ValidatedAggregatorResponse {
  return AggregatorExecuteResponseSchema.parse(input);
}

export const AGGREGATOR_MIN_TIMEOUT_MS = 500;
export const AGGREGATOR_MAX_TIMEOUT_MS = 300000;
export const AGGREGATOR_DEFAULT_TIMEOUT_MS = 10000;

export const VALID_STRATEGIES: AggregatorStrategy[] = ['priority', 'union', 'first-success', 'priority-merge'];
