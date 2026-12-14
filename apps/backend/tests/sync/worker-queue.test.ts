/**
 * Real-database test: a queued SyncJob is claimed atomically by the
 * SyncWorker, executed under the per-provider Redis lock, and finalized
 * as SUCCESS in Postgres. Two concurrent workers must execute it once.
 *
 * Uses the real DATABASE_URL / REDIS_URL from apps/backend/.env.
 * The orchestrator is stubbed (provider sync itself is covered elsewhere);
 * the DB claim, Redis lock and status transitions under test are real.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { SyncWorker } from '../../src/services/sync/Worker';
import { connectRedis, disconnectRedis, redis } from '../../src/config/redis';

const prisma = new PrismaClient();
const PROVIDER = 'test-worker-provider';
const LOCK_KEY = `sync:lock:${PROVIDER}`;
// Unique per run so the test never touches real scheduler jobs.
const jobKey = `test.worker.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;

async function waitForStatus(
  jobId: string,
  wanted: string,
  timeoutMs = 20_000
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let status = '';
  while (Date.now() < deadline) {
    const job = await prisma.syncJob.findUnique({
      where: { id: jobId },
      select: { status: true },
    });
    status = job?.status ?? '';
    if (status === wanted) return status;
    await new Promise((r) => setTimeout(r, 200));
  }
  return status;
}

describe('SyncWorker against real Postgres + Redis', () => {
  it('queued job goes to SUCCESS exactly once with two competing workers, lock released after', async () => {
    await connectRedis();

    const runFullCatalogSync = vi.fn(async () => {
      // Widen the race window so a broken claim would double-execute.
      await new Promise((r) => setTimeout(r, 300));
      return {};
    });
    const orchestrator = {
      runFullCatalogSync,
      processNewReleases: vi.fn(async () => {}),
    } as any;

    const job = await prisma.syncJob.create({
      data: {
        jobKey,
        type: 'FULL_CATALOG',
        provider: PROVIDER,
        correlationId: `test-${jobKey}`,
        idempotencyKey: jobKey,
      },
    });
    expect(job.status).toBe('PENDING');

    const workerA = new SyncWorker(prisma, orchestrator);
    const workerB = new SyncWorker(prisma, orchestrator);
    void workerA.start().catch(() => undefined);
    void workerB.start().catch(() => undefined);

    try {
      const finalStatus = await waitForStatus(job.id, 'SUCCESS');
      expect(finalStatus).toBe('SUCCESS');
      expect(runFullCatalogSync).toHaveBeenCalledTimes(1);
      expect(runFullCatalogSync).toHaveBeenCalledWith(PROVIDER);

      const finished = await prisma.syncJob.findUnique({
        where: { id: job.id },
        select: { finishedAt: true, startedAt: true, error: true },
      });
      expect(finished?.startedAt).toBeTruthy();
      expect(finished?.finishedAt).toBeTruthy();
      expect(finished?.error).toBeNull();

      // Provider lock released on completion.
      expect(await redis.get(LOCK_KEY)).toBeNull();
    } finally {
      await workerA.stop();
      await workerB.stop();
      await prisma.syncJob.deleteMany({ where: { jobKey } });
      await redis.del(LOCK_KEY);
    }
  }, 30_000);

  afterAll(async () => {
    await prisma.$disconnect();
    await disconnectRedis();
  });
});
