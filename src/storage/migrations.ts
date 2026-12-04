import type Database from 'better-sqlite3';

export interface Migration {
  version: number;
  name: string;
  up: (db: Database.Database) => void;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS audit_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp INTEGER NOT NULL,
          user_id TEXT NOT NULL,
          user_tag TEXT NOT NULL,
          guild_id TEXT,
          channel_id TEXT,
          command TEXT NOT NULL,
          app_id TEXT,
          options_json TEXT NOT NULL,
          result TEXT NOT NULL,
          duration_ms INTEGER NOT NULL,
          reason TEXT,
          detail TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_log(timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_id, timestamp DESC);
        CREATE INDEX IF NOT EXISTS idx_audit_app ON audit_log(app_id, timestamp DESC);

        CREATE TABLE IF NOT EXISTS bot_state (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS action_cooldowns (
          key TEXT PRIMARY KEY,
          last_action_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS restart_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp INTEGER NOT NULL,
          app_id TEXT NOT NULL,
          user_id TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_restart_history_ts ON restart_history(timestamp DESC);

        CREATE TABLE IF NOT EXISTS confirm_tokens (
          token TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          action TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          used_at INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_confirm_expires ON confirm_tokens(expires_at);
      `);
    },
  },
];

export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((r) => r.version));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    const tx = db.transaction(() => {
      migration.up(db);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        Date.now(),
      );
    });
    tx();
  }
}
