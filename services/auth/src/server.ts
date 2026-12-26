import './instrumentation';
import { createRedisClient, logger, stopTracing } from '@app/common';
import { createApp } from './app';
import { loadAuthConfig } from './config';
import { createPool } from './db';

async function main(): Promise<void> {
  const config = loadAuthConfig();
  const pool = createPool(config);
  const redis = createRedisClient(config);
  const app = createApp({ config, pool, redis });

  const server = app.listen(config.PORT, () =>
    logger.info({ port: config.PORT }, 'auth listening'),
  );

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'shutting down');
    server.close(() => {
      void Promise.allSettled([pool.end(), redis.quit(), stopTracing()]).then(() =>
        process.exit(0),
      );
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'auth failed to start');
  process.exit(1);
});
