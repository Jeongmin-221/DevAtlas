import { EventEmitter } from 'node:events';
import type { Job, JobStatus } from '@devatlas/shared';
import type { DevAtlasDatabase } from '../storage/db.js';
import { newId, nowIso } from '../utils/id.js';
import { hostIdentity, processStartToken } from '../utils/worker-owner.js';

interface JobRow {
  id: string;
  project_id: string;
  type: string;
  worker_type: string;
  status: JobStatus;
  progress: number;
  requested_by: string;
  payload_json: string;
  result_json: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface JobEvent {
  job: Job;
  message?: string;
}

export type JobHandler = (
  job: Job,
  reportProgress: (progress: number, message?: string) => void,
) => Promise<Record<string, unknown>>;

/**
 * 홈서버 중앙 비동기 작업 실행기.
 * Phase 1에서는 정적 코드 분석(analyzer)에 사용되며,
 * 추후 GitHub 동기화(git_sync), 외부 AI CLI(ai_cli), 멀티 모델 오케스트레이션(orchestrator)의 공통 확장 경계가 된다.
 */
export class JobRunner {
  private readonly handlers = new Map<string, JobHandler>();
  private readonly emitter = new EventEmitter();
  private readonly ownerId = newId('worker');
  private readonly recoveryTimer: ReturnType<typeof setInterval>;
  private closed = false;

  constructor(private readonly database: DevAtlasDatabase) {
    this.emitter.setMaxListeners(100);
    this.database.workerId = this.ownerId;
    this.database.db.prepare(`INSERT INTO worker_owners
      (owner_id,host_id,pid,start_token,last_seen_at) VALUES (?,?,?,?,?)`)
      .run(this.ownerId,hostIdentity(),process.pid,processStartToken(process.pid),nowIso());
    this.recoveryTimer = setInterval(() => {
      if (this.closed) return;
      try {
        this.database.db.prepare('UPDATE worker_owners SET last_seen_at=? WHERE owner_id=?').run(nowIso(),this.ownerId);
        this.database.recoverInterruptedWork();
      } catch { /* A contended writer will be checked on the next interval. */ }
    }, 5000);
    this.recoveryTimer.unref();
  }

  public registerHandler(type: string, handler: JobHandler): void {
    this.handlers.set(type, handler);
  }

  public subscribe(jobId: string, listener: (event: JobEvent) => void): () => void {
    const channel = `job:${jobId}`;
    this.emitter.on(channel, listener);
    return () => {
      this.emitter.off(channel, listener);
    };
  }

  public enqueue(params: {
    projectId: string;
    type: string;
    workerType?: string;
    requestedBy?: string;
    payload?: Record<string, unknown>;
  }): Job {
    const id = newId('job');
    const now = nowIso();

    this.database.db
      .prepare(
        `INSERT INTO jobs (
          id, project_id, type, worker_type, status, progress,
          requested_by, payload_json, created_at, updated_at, owner_id
        ) VALUES (?, ?, ?, ?, 'queued', 0, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.projectId,
        params.type,
        params.workerType ?? 'analyzer',
        params.requestedBy ?? 'system',
        JSON.stringify(params.payload ?? {}),
        now,
        now,
        this.ownerId,
      );

    const job = this.getById(id)!;
    queueMicrotask(() => {
      void this.execute(id);
    });
    return job;
  }

  public async executeNow(params: {
    projectId: string;
    type: string;
    workerType?: string;
    requestedBy?: string;
    payload?: Record<string, unknown>;
  }): Promise<Job> {
    const id = newId('job');
    const now = nowIso();

    this.database.db
      .prepare(
        `INSERT INTO jobs (
          id, project_id, type, worker_type, status, progress,
          requested_by, payload_json, created_at, updated_at, owner_id
        ) VALUES (?, ?, ?, ?, 'queued', 0, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.projectId,
        params.type,
        params.workerType ?? 'analyzer',
        params.requestedBy ?? 'system',
        JSON.stringify(params.payload ?? {}),
        now,
        now,
        this.ownerId,
      );

    await this.execute(id);
    return this.getById(id)!;
  }

  public getById(id: string): Job | null {
    const row = this.database.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as
      | JobRow
      | undefined;
    return row ? this.mapRow(row) : null;
  }

  public listByProject(projectId: string, limit = 20, excludedType: string | null = null): Job[] {
    const rows = this.database.db
      .prepare('SELECT * FROM jobs WHERE project_id = ? AND (? IS NULL OR type != ?) ORDER BY created_at DESC LIMIT ?')
      .all(projectId, excludedType, excludedType, limit) as unknown as JobRow[];
    return rows.map((r) => this.mapRow(r));
  }

  private async execute(jobId: string): Promise<void> {
    if (this.closed) return;
    const job = this.getById(jobId);
    if (!job || job.status === 'interrupted') return;

    const handler = this.handlers.get(job.type);
    if (!handler) {
      this.updateJob(jobId, {
        status: 'failed',
        errorMessage: `No handler registered for job type: ${job.type}`,
      });
      return;
    }

    this.updateJob(jobId, { status: 'running', progress: 5 }, '작업을 시작합니다.');

    try {
      const result = await handler(this.getById(jobId)!, (progress, message) => {
        const clamped = Math.min(99, Math.max(5, Math.round(progress)));
        if (this.getById(jobId)?.status === 'interrupted') return;
        this.updateJob(jobId, { status: 'running', progress: clamped }, message);
      });
      if (this.getById(jobId)?.status === 'interrupted') return;
      this.updateJob(jobId, { status: 'completed', progress: 100, result }, '작업이 완료되었습니다.');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isCancelled =
        this.getById(jobId)?.status === 'interrupted' ||
        (err instanceof Error && err.name === 'RunCancelledError');
      if (isCancelled) {
        this.updateJob(jobId, { status: 'interrupted', errorMessage: message || '사용자가 작업을 중단했습니다.' }, message);
        return;
      }
      this.updateJob(jobId, { status: 'failed', errorMessage: message }, `오류: ${message}`);
    }
  }

  private updateJob(
    jobId: string,
    patch: {
      status?: JobStatus;
      progress?: number;
      result?: Record<string, unknown> | null;
      errorMessage?: string | null;
    },
    message?: string,
  ): void {
    if (this.closed) return;
    const current = this.getById(jobId);
    if (!current) return;

    const now = nowIso();
    this.database.db
      .prepare(
        `UPDATE jobs
         SET status = ?, progress = ?, result_json = ?, error_message = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? current.status,
        patch.progress ?? current.progress,
        patch.result !== undefined
          ? patch.result
            ? JSON.stringify(patch.result)
            : null
          : current.result
            ? JSON.stringify(current.result)
            : null,
        patch.errorMessage !== undefined ? patch.errorMessage : current.errorMessage,
        now,
        jobId,
      );

    const updated = this.getById(jobId);
    if (updated) {
      this.emitter.emit(`job:${jobId}`, { job: updated, message } satisfies JobEvent);
    }
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.recoveryTimer);
    this.database.db.prepare('UPDATE worker_owners SET closed_at=? WHERE owner_id=?').run(nowIso(),this.ownerId);
    this.database.recoverInterruptedWork();
    this.emitter.removeAllListeners();
  }

  private mapRow(row: JobRow): Job {
    return {
      id: row.id,
      projectId: row.project_id,
      type: row.type,
      workerType: row.worker_type,
      status: row.status,
      progress: row.progress,
      requestedBy: row.requested_by,
      payload: JSON.parse(row.payload_json) as Record<string, unknown>,
      result: row.result_json ? (JSON.parse(row.result_json) as Record<string, unknown>) : null,
      errorMessage: row.error_message,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
