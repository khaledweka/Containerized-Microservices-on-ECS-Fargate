import './instrumentation';
import path from 'node:path';
import { logger, runMigrations } from '@app/common';
import { loadDbConfig } from './config';
import { createPool } from './db';

/** One-off ECS task entrypoint: `node dist/migrate.js`. Runs before services roll out. */
async function main(): Promise<void> {
  const pool = createPool(loadDbConfig());
  try {
    await runMigrations(pool, path.join(__dirname, '..', 'migrations'), 'auth');
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'auth migration failed');
  process.exit(1);
});
