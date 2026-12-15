import { Router } from 'express';
import { env } from '../config/env';

// Read-only visibility into the internal API aggregator (apps/api-aggregator).
// The backend is an optional consumer: when AGGREGATOR_URL is unset this
// reports disabled, and aggregator outages never affect backend operation.
// Mounted behind authMiddleware (management visibility).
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
      },
    });
  }
});

export default router;
