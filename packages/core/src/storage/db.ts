import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from './migrations.js';
import { nowIso } from '../utils/id.js';

export class DevAtlasDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;
  private closed = false;
  private transactionDepth = 0;
  private savepointSequence = 0;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.configurePragmas();
    this.migrate();
  }

  private configurePragmas(): void {
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    if (this.dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
    }
  }

  public migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.db
      .prepare('SELECT version FROM schema_migrations')
      .all() as Array<{ version: number }>;
    const applied = new Set(appliedRows.map((r) => r.version));

    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      this.transaction(() => {
        this.db.exec(migration.sql);
        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, nowIso());
      });
    }
  }

  public transaction<T>(fn: () => T): T {
    const nested = this.transactionDepth > 0;
    const savepoint = `devatlas_${++this.savepointSequence}`;
    this.db.exec(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN IMMEDIATE');
    this.transactionDepth++;
    try {
      const result = fn();
      if (result && typeof (result as { then?: unknown }).then === 'function') {
        throw new Error('Database transactions must be synchronous');
      }
      this.db.exec(nested ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec(nested ? `ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}` : 'ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      this.transactionDepth--;
    }
  }

  /**
   * 비정상 종료로 running 상태에 고착된 잡과 스냅샷을 interrupted로 복구한다.
   */
  public recoverInterruptedWork(): { jobsRecovered: number; snapshotsRecovered: number } {
    const now = nowIso();
    const jobRes = this.db
      .prepare(
        `UPDATE jobs
         SET status = 'interrupted',
             error_message = COALESCE(error_message, 'Server restarted while job was running'),
             updated_at = ?
         WHERE status IN ('running', 'queued')`,
      )
      .run(now);

    const snapRes = this.db
      .prepare(
        `UPDATE analysis_snapshots
         SET status = 'interrupted',
             error_message = COALESCE(error_message, 'Server restarted while analysis was running'),
             completed_at = COALESCE(completed_at, ?)
         WHERE status = 'running'`,
      )
      .run(now);

    return {
      jobsRecovered: Number(jobRes.changes ?? 0),
      snapshotsRecovered: Number(snapRes.changes ?? 0),
    };
  }

  public checkpointAndClose(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.dbPath !== ':memory:') {
        this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      }
    } catch {
      // ignore checkpoint errors during shutdown
    }
    this.db.close();
  }
}
