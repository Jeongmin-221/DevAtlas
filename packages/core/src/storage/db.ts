import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from './migrations.js';
import { nowIso } from '../utils/id.js';
import { isWorkerAlive, type WorkerOwnerRow } from '../utils/worker-owner.js';

export class DevAtlasDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;
  private closed = false;
  private transactionDepth = 0;
  private savepointSequence = 0;
  public workerId: string | null = null;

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
    return this.transaction(() => {
      const now = nowIso();
      const cutoff = new Date(Date.now() - 5 * 60_000).toISOString();
      const owners = this.db.prepare('SELECT * FROM worker_owners').all() as unknown as WorkerOwnerRow[];
      const dead = new Set(owners.filter(o => !isWorkerAlive(o)).map(o => o.owner_id));
      const abandoned = (owner: string | null, updatedAt: string): boolean =>
        owner ? dead.has(owner) : updatedAt < cutoff;
      let jobsRecovered = 0;
      let snapshotsRecovered = 0;
      const jobs = this.db.prepare("SELECT id, owner_id, updated_at FROM jobs WHERE status IN ('running','queued')")
        .all() as Array<{id:string;owner_id:string|null;updated_at:string}>;
      for (const job of jobs) if (abandoned(job.owner_id, job.updated_at)) {
        this.db.prepare("UPDATE jobs SET status='interrupted',error_message=COALESCE(error_message,'Work owner exited'),updated_at=? WHERE id=?")
          .run(now, job.id);
        jobsRecovered++;
      }
      const snapshots = this.db.prepare("SELECT id,owner_id,started_at FROM analysis_snapshots WHERE status='running'")
        .all() as Array<{id:string;owner_id:string|null;started_at:string}>;
      for (const snapshot of snapshots) if (abandoned(snapshot.owner_id, snapshot.started_at)) {
        this.db.prepare("UPDATE analysis_snapshots SET status='interrupted',error_message=COALESCE(error_message,'Analysis owner exited'),completed_at=? WHERE id=?")
          .run(now, snapshot.id);
        snapshotsRecovered++;
      }
      for (const owner of dead) this.db.prepare('DELETE FROM analysis_locks WHERE owner_id=?').run(owner);
      return { jobsRecovered, snapshotsRecovered };
    });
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
