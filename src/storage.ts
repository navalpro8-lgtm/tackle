import type { InstallationStore } from '@slack/bolt';
import type { Config } from './config.js';
import { TokenCipher } from './crypto.js';
import { openDatabase, pingDatabase } from './db.js';
import {
  openPostgresPool,
  pingPostgres,
  PostgresInstallationStore,
} from './store/postgresInstallationStore.js';
import { SqliteInstallationStore } from './store/sqliteInstallationStore.js';

/** Everything the app needs from a database backend. */
export interface Storage {
  installationStore: InstallationStore;
  /** Liveness probe for /health. */
  ping: () => boolean | Promise<boolean>;
  close: () => void | Promise<void>;
}

export function openSqliteStorage(config: Config): Storage {
  const db = openDatabase(config.databasePath);
  return {
    installationStore: new SqliteInstallationStore(db, new TokenCipher(config.encryptionKey)),
    ping: () => pingDatabase(db),
    close: () => {
      if (db.open) db.close();
    },
  };
}

export async function openPostgresStorage(
  config: Config & { databaseUrl: string },
): Promise<Storage> {
  const pool = await openPostgresPool(config.databaseUrl);
  return {
    installationStore: new PostgresInstallationStore(pool, new TokenCipher(config.encryptionKey)),
    ping: () => pingPostgres(pool),
    close: () => pool.end(),
  };
}

/** Postgres when DATABASE_URL is set, otherwise SQLite at DATABASE_PATH. */
export async function openStorage(config: Config): Promise<Storage> {
  if (config.databaseUrl)
    return openPostgresStorage({ ...config, databaseUrl: config.databaseUrl });
  return openSqliteStorage(config);
}
