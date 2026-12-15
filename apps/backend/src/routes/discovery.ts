import { Router } from 'express';
import { redis } from '../config/redis';

// Read-only discovery visibility. The DiscoveryScheduler is deliberately
// disabled in the scheduler process (see scheduler.ts); health records are
// still readable from Redis when present. This route never mutates state.
const router = Router();
const HEALTH_PREFIX = 'discovery:health:';

router.get('/status', async (_req, res) => {
  try {
    const keys = await redis.keys(`${HEALTH_PREFIX}*`);
    const providers: unknown[] = [];
    for (const key of keys) {
      try {
        const raw = await redis.get(key);
        if (raw) {
          providers.push(JSON.parse(raw));
        }
      } catch {
        // Skip malformed health records rather than failing the whole route.
      }
    }
    res.json({
      success: true,
      data: {
        scheduler: 'disabled',
        providers,
      },
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

export default router;
