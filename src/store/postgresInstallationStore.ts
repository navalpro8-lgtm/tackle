import type { Installation, InstallationQuery, InstallationStore } from '@slack/bolt';
import type { Pool } from 'pg';
import type { TokenCipher } from '../crypto.js';
import { InstallationNotFoundError, keyFromInstallation, keyFromQuery } from './keys.js';

interface Row {
  payload_enc: string;
}

/** Arbitrary constant: serialises migrations when several instances start at once. */
const MIGRATION_LOCK_ID = 7_261_001;

/** Same table as SQLite, with native booleans and timestamps. Append only; never edit. */
const MIGRATIONS: string[] = [
  `CREATE TABLE installations (
     enterprise_id         TEXT        NOT NULL DEFAULT '',
     team_id               TEXT        NOT NULL DEFAULT '',
     is_enterprise_install BOOLEAN     NOT NULL DEFAULT FALSE,
     team_name             TEXT,
     enterprise_name       TEXT,
     payload_enc           TEXT        NOT NULL,
     installed_at          TIMESTAMPTZ NOT NULL,
     updated_at            TIMESTAMPTZ NOT NULL,
     PRIMARY KEY (enterprise_id, team_id)
   )`,
];

/**
 * Creates a connection pool. `pg` is an optional dependency, so it is loaded on demand
 * and a missing install produces a clear error instead of a crash at startup.
 */
export async function openPostgresPool(connectionString: string): Promise<Pool> {
  let pg: typeof import('pg');
  try {
    pg = await import('pg');
  } catch {
    throw new Error(
      "DATABASE_URL is set but the optional 'pg' package is not installed. Run: npm install pg",
    );
  }
  const pool = new pg.default.Pool({ connectionString });
  // Idle clients can emit errors (e.g. the server restarts). Without a listener Node would
  // crash; pg replaces the broken client and /health reports failures on the next probe.
  pool.on('error', () => undefined);
  await migratePostgres(pool);
  return pool;
}

/** Applies pending migrations inside one transaction, guarded by an advisory lock. */
export async function migratePostgres(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK_ID]);
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)',
    );
    const { rows } = await client.query<{ current: number }>(
      'SELECT COALESCE(MAX(version), 0)::int AS current FROM schema_migrations',
    );
    const current = rows[0]?.current ?? 0;
    for (let i = current; i < MIGRATIONS.length; i++) {
      await client.query(MIGRATIONS[i] as string);
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [i + 1]);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Cheap liveness probe used by /health. */
export async function pingPostgres(pool: Pool): Promise<boolean> {
  try {
    const res = await pool.query('SELECT 1 AS ok');
    return res.rowCount === 1;
  } catch {
    return false;
  }
}

/**
 * Bolt InstallationStore backed by Postgres. Mirrors SqliteInstallationStore: the same
 * (enterprise_id, team_id) key, and the whole Installation object encrypted with
 * AES-256-GCM before it is written. Nothing in this class logs tokens or payloads.
 */
export class PostgresInstallationStore implements InstallationStore {
  readonly #pool: Pool;
  readonly #cipher: TokenCipher;
  readonly #now: () => Date;

  constructor(pool: Pool, cipher: TokenCipher, now: () => Date = () => new Date()) {
    this.#pool = pool;
    this.#cipher = cipher;
    this.#now = now;
  }

  async storeInstallation<AuthVersion extends 'v1' | 'v2'>(
    installation: Installation<AuthVersion, boolean>,
  ): Promise<void> {
    const key = keyFromInstallation(installation);
    const now = this.#now();
    await this.#pool.query(
      `INSERT INTO installations
         (enterprise_id, team_id, is_enterprise_install, team_name, enterprise_name,
          payload_enc, installed_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
       ON CONFLICT (enterprise_id, team_id) DO UPDATE SET
         is_enterprise_install = EXCLUDED.is_enterprise_install,
         team_name             = EXCLUDED.team_name,
         enterprise_name       = EXCLUDED.enterprise_name,
         payload_enc           = EXCLUDED.payload_enc,
         updated_at            = EXCLUDED.updated_at`,
      [
        key.enterpriseId,
        key.teamId,
        Boolean(installation.isEnterpriseInstall),
        installation.team?.name ?? null,
        installation.enterprise?.name ?? null,
        this.#cipher.encrypt(JSON.stringify(installation)),
        now,
      ],
    );
  }

  async fetchInstallation(
    query: InstallationQuery<boolean>,
  ): Promise<Installation<'v1' | 'v2', boolean>> {
    const key = keyFromQuery(query);
    const { rows } = await this.#pool.query<Row>(
      'SELECT payload_enc FROM installations WHERE enterprise_id = $1 AND team_id = $2',
      [key.enterpriseId, key.teamId],
    );
    const row = rows[0];
    if (!row) throw new InstallationNotFoundError(key);
    return JSON.parse(this.#cipher.decrypt(row.payload_enc)) as Installation;
  }

  async deleteInstallation(query: InstallationQuery<boolean>): Promise<void> {
    const key = keyFromQuery(query);
    await this.#pool.query('DELETE FROM installations WHERE enterprise_id = $1 AND team_id = $2', [
      key.enterpriseId,
      key.teamId,
    ]);
  }
}
