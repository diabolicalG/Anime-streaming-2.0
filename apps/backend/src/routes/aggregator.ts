import { Router } from 'express';
import { env } from '../config/env';
import { AggregatorService } from '../services/aggregator';
import { authMiddleware } from '../middleware/auth';
import { auditMiddleware } from '../middleware/audit';
import { ssrfMiddleware } from '../middleware/ssrf';

// Read-only visibility into the internal API aggregator (apps/api-aggregator).
// The backend is an optional consumer: when AGGREGATOR_URL is unset this
// reports disabled, and aggregator outages never affect backend operation.
// Mounted behind authMiddleware (management visibility).

const aggregatorService = env.AGGREGATOR_URL && env.AGGREGATOR_SERVICE_USERNAME && env.AGGREGATOR_SERVICE_PASSWORD
  ? new AggregatorService({
      baseUrl: env.AGGREGATOR_URL,
      serviceUsername: env.AGGREGATOR_SERVICE_USERNAME,
      servicePassword: env.AGGREGATOR_SERVICE_PASSWORD,
    })
  : null;

const router = Router();

router.get('/status', async (_req, res) => {
  const base = env.AGGREGATOR_URL?.replace(/\/+$/, '');
  if (!base) {
    res.json({ success: true, data: { enabled: false } });
    return;
  }
  const started = Date.now();
  try {
    const response = await fetch(`${base}/`, {
      signal: AbortSignal.timeout(2000),
    });
    const body = (await response.json().catch(() => ({}))) as {
      service?: string;
    };
    res.json({
      success: true,
      data: {
        enabled: true,
        reachable: response.ok,
        status: response.status,
        latencyMs: Date.now() - started,
        service: body?.service ?? null,
        executionEnabled: aggregatorService !== null,
      },
    });
  } catch (error: any) {
    res.json({
      success: true,
      data: {
        enabled: true,
        reachable: false,
        latencyMs: Date.now() - started,
        error: error?.name ?? 'unreachable',
        executionEnabled: aggregatorService !== null,
      },
    });
  }
});

router.post('/execute', authMiddleware, auditMiddleware, ssrfMiddleware, async (req, res) => {
  if (!aggregatorService) {
    res.status(503).json({
      success: false,
      error: { code: 'AGGREGATOR_UNAVAILABLE', message: 'Aggregator execution integration is not configured' },
    });
    return;
  }

  try {
    const response = await aggregatorService.execute(req.body);
    res.json({
      success: true,
      data: response,
    });
  } catch (error: any) {
    const code = error?.code ?? 'AGGREGATOR_UNAVAILABLE';
    const statusCode = error?.statusCode ?? 502;
    res.status(statusCode).json({
      success: false,
      error: {
        code,
        message: error?.message ?? 'Aggregator execution failed',
        provider: error?.provider,
        details: error?.details,
      },
    });
  }
});

export default router;
export { aggregatorService };
