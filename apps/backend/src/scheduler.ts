import 'dotenv/config';

import { prisma } from './config/prisma';
import { connectRedis, disconnectRedis } from './config/redis';
import { providerRegistry } from './services/streaming';
import { createSyncScheduler } from './services/sync/SyncScheduler';
import { createSyncWorker } from './services/sync/Worker';
import { SyncOrchestrator } from './services/sync/SyncOrchestrator';

let shuttingDown = false;

async function startScheduler() {
  try {
    await connectRedis();
    console.log('Redis connected');

    await prisma.$connect();
    console.log('Database connected');

    providerRegistry.initialize();
    console.log('Streaming providers initialized');

    const scheduler = await createSyncScheduler(prisma);

    await scheduler.start();
    console.log('Sync scheduler started');

    // Execute the jobs the scheduler enqueues. The worker claims jobs
    // atomically (PENDING -> RUNNING), holds a per-provider Redis lock,
    // and finalizes atomically; the scheduler's watchdog recovers stale
    // RUNNING jobs. DiscoveryScheduler deliberately stays off.
    const orchestrator = new SyncOrchestrator(prisma);
    const worker = createSyncWorker(prisma, orchestrator);
    void worker.start().catch((error) => {
      console.error('SyncWorker exited with error:', error);
    });
    console.log('Sync worker started');

    const shutdown = async (signal: string) => {
      if (shuttingDown) return;
      shuttingDown = true;

      console.log(`\n${signal} received. Shutting down scheduler...`);

      try {
        await scheduler.stop();
        // Clean shutdown: stop claiming new jobs and wait for any
        // in-flight job to finish (releasing its provider lock) before
        // closing connections.
        await worker.stop();
        await disconnectRedis();
        await prisma.$disconnect();

        console.log('Scheduler connections closed. Goodbye!');
        process.exit(0);
      } catch (error) {
        console.error('Scheduler shutdown error:', error);
        process.exit(1);
      }
    };

    process.on('SIGTERM', () => {
      void shutdown('SIGTERM');
    });

    process.on('SIGINT', () => {
      void shutdown('SIGINT');
    });
  } catch (error) {
    console.error('Failed to start SyncScheduler:', error);

    await disconnectRedis().catch(() => undefined);
    await prisma.$disconnect().catch(() => undefined);

    process.exit(1);
  }
}

void startScheduler();
