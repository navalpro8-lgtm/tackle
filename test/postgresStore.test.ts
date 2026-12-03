import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import {
  migratePostgres,
  openPostgresPool,
  pingPostgres,
} from '../src/store/postgresInstallationStore.js';

// Postgres-only behaviour. Skipped unless TEST_DATABASE_URL is set (see CONTRIBUTING.md).
const POSTGRES_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!POSTGRES_URL)('Postgres migrations and health', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = await openPostgresPool(POSTGRES_URL as string);
  });

  afterAll(async () => {
    await pool.end();
  });

  it('can run migrations repeatedly without error or duplicates', async () => {
    await migratePostgres(pool);
    await migratePostgres(pool);
    const { rows } = await pool.query<{ n: number }>(
      'SELECT COUNT(*)::int AS n FROM schema_migrations',
    );
    expect(rows[0]?.n).toBe(1);
  });

  it('tolerates several instances migrating at the same time', async () => {
    await expect(
      Promise.all([migratePostgres(pool), migratePostgres(pool), migratePostgres(pool)]),
    ).resolves.toBeDefined();
  });

  it('uses (enterprise_id, team_id) as the primary key', async () => {
    const { rows } = await pool.query<{ column_name: string }>(
      `SELECT a.attname AS column_name
         FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
        WHERE i.indrelid = 'installations'::regclass AND i.indisprimary
        ORDER BY a.attname`,
    );
    expect(rows.map((r) => r.column_name)).toEqual(['enterprise_id', 'team_id']);
  });

  it('pingPostgres is true when up and false once the pool is closed', async () => {
    expect(await pingPostgres(pool)).toBe(true);
    const closed = await openPostgresPool(POSTGRES_URL as string);
    await closed.end();
    expect(await pingPostgres(closed)).toBe(false);
  });
});
