import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Pool } from 'pg';
import { logger } from './logger';

/** Arbitrary but fixed key so concurrent task starts serialize their migrations. */
const MIGRATION_LOCK_KEY = 728_311;

/**
 * Applies pending *.sql files in lexical order, each in its own transaction.
 * Runs as a one-off ECS task (or during local compose startup), never per request.
 */
export async function runMigrations(
  pool: Pool,
  migrationsDir: string,
  schema: string,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    // In AWS the bootstrap task creates the schema, and service roles may not create one.
    // `CREATE SCHEMA IF NOT EXISTS` checks that privilege even when the schema exists, so look first.
    const existing = await client.query('SELECT 1 FROM pg_namespace WHERE nspname = $1', [schema]);
    if (existing.rows.length === 0) {
      await client.query(`CREATE SCHEMA ${schema}`);
    }
    await client.query(
      `CREATE TABLE IF NOT EXISTS ${schema}.schema_migrations (
         name TEXT PRIMARY KEY,
         applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
    );

    const applied = new Set(
      (
        await client.query<{ name: string }>(`SELECT name FROM ${schema}.schema_migrations`)
      ).rows.map((row) => row.name),
    );
    const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();

    for (const file of files.filter((name) => !applied.has(name))) {
      const sql = await readFile(path.join(migrationsDir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(`INSERT INTO ${schema}.schema_migrations (name) VALUES ($1)`, [file]);
        await client.query('COMMIT');
        logger.info({ migration: file, schema }, 'migration applied');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
  } finally {
    await client
      .query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY])
      .catch(() => undefined);
    client.release();
  }
}
