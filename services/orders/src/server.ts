import './instrumentation';
import { logger, stopTracing } from '@app/common';
import { createApp } from './app';
import { loadOrdersConfig } from './config';
import { createPool } from './db';

async function main(): Promise<void> {
  const config = loadOrdersConfig();
  const pool = createPool(config);
  const app = createApp({ config, pool });

  const server = app.listen(config.PORT, () =>
    logger.info({ port: config.PORT }, 'orders listening'),
  );

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'shutting down');
    server.close(() => {
      void Promise.allSettled([pool.end(), stopTracing()]).then(() => process.exit(0));
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'orders failed to start');
  process.exit(1);
});
