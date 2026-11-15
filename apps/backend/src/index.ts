import 'dotenv/config';
import { createApp } from './app';
import { env, isProduction } from './config/env';
import { connectRedis, disconnectRedis } from './config/redis';
import { prisma } from './config/prisma';
import { providerRegistry } from './services/streaming';
import { episodeCache } from './services/cache';

async function startServer() {
  try {
    await connectRedis();
    console.log('Redis connected');

    await prisma.$connect();
    console.log('Database connected');

    providerRegistry.initialize();
    console.log('Streaming providers initialized');

    const app = createApp();

    const server = app.listen(env.PORT, () => {
      console.log(`🚀 Server running on port ${env.PORT} (${env.NODE_ENV})`);
      console.log(`   API: http://localhost:${env.PORT}/api`);
      console.log(`   Health: http://localhost:${env.PORT}/api/health`);
    });

    // Clear stale episode-source cache on boot. Anivexa's Settlar URLs are
    // tied to the Anivexa process lifetime. After a restart, old URLs are
    // dead. Flushing the cache forces fresh fetches on the next request.
    void (async () => {
      try {
        await episodeCache.clear?.();
        console.log('[startup] cleared episode source cache');
      } catch (e) {
        console.warn('[startup] failed to clear episode cache:', e);
      }
    })();

    const shutdown = async (signal: string) => {
      console.log(`\n${signal} received. Shutting down gracefully...`);
      server.close(async () => {
        await disconnectRedis();
        await prisma.$disconnect();
        console.log('Connections closed. Goodbye!');
        process.exit(0);
      });

      setTimeout(() => {
        console.error('Forced shutdown after timeout');
        process.exit(1);
      }, 10000);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();
