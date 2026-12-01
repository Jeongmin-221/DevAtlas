import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { GitActivity, Project } from '@devatlas/shared';
import { assertProjectPathAllowed, type AppConfig } from '../config.js';

/**
 * 프로젝트 Git 저장소의 읽기 전용 활동 요약 (모바일 홈 대시보드용).
 * - "push"는 원격 추적 브랜치(@{u})에 올라간 커밋을 커미터 날짜별로 센 값이다.
 *   (원격 추적 브랜치가 없으면 로컬 HEAD 커밋을 세고 `upstream: null`로 알린다.)
 * - git 명령은 고정 인자 + execFile(셸 없음) + 시간 제한으로만 실행하고, 저장소를 절대 수정하지 않는다.
 *   네트워크 fetch도 하지 않으므로 앞섬/뒤처짐은 마지막 fetch 기준이다.
 */
export class GitActivityService {
  private readonly cache = new Map<string, { at: number; value: GitActivity }>();
  private static readonly TTL_MS = 60_000;

  constructor(private readonly config: AppConfig) {}

  async getActivity(project: Project, days: number, now: Date = new Date()): Promise<GitActivity> {
    const span = Math.max(1, Math.min(90, Math.floor(days)));
    const key = `${project.id}:${project.updatedAt}:${span}:${formatLocalDate(now)}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < GitActivityService.TTL_MS) return hit.value;
    const value = await this.compute(project, span, now);
    this.cache.set(key, { at: Date.now(), value });
    if (this.cache.size > 500) this.cache.clear();
    return value;
  }

  private async compute(project: Project, days: number, now: Date): Promise<GitActivity> {
    const empty = (reason: string): GitActivity => ({
      available: false,
      reason,
      branch: null,
      upstream: null,
      ahead: 0,
      behind: 0,
      dirtyFiles: 0,
      lastPushAt: null,
      total: 0,
      daily: buildDays(days, now).map((date) => ({ date, count: 0 })),
    });

    let root: string;
    try {
      root = assertProjectPathAllowed(project.rootPath, this.config);
    } catch {
      return empty('path_not_allowed');
    }
    try {
      root = fs.realpathSync(root);
    } catch {
      return empty('path_missing');
    }
    const topLevel = await runGit(root, ['rev-parse', '--show-toplevel']);
    if (!topLevel || path.resolve(topLevel) !== root) return empty('not_a_git_repo');

    const branch = await runGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const upstream = await runGit(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    const counts = upstream ? await runGit(root, ['rev-list', '--left-right', '--count', 'HEAD...@{u}']) : null;
    const [ahead, behind] = (counts ?? '0\t0').split(/\s+/).map((n) => Number.parseInt(n, 10) || 0);
    const status = await runGit(root, ['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=dirty']);
    const dirtyFiles = status ? status.split(/\r?\n/).filter(Boolean).length : 0;

    const dates = buildDays(days, now);
    const since = `${dates[0]}T00:00:00`;
    const ref = upstream ? '@{u}' : 'HEAD';
    const log = await runGit(root, ['log', ref, `--since=${since}`, '--format=%cI', '--no-merges', '-n', '5000']);
    const lastIso = await runGit(root, ['log', ref, '-1', '--format=%cI']);

    const byDay = new Map(dates.map((d) => [d, 0]));
    for (const line of (log ?? '').split(/\r?\n/)) {
      const day = localDay(line);
      if (day && byDay.has(day)) byDay.set(day, (byDay.get(day) ?? 0) + 1);
    }
    const daily = dates.map((date) => ({ date, count: byDay.get(date) ?? 0 }));

    return {
      available: true,
      reason: null,
      branch: branch && branch !== 'HEAD' ? branch : null,
      upstream: upstream ?? null,
      ahead: upstream ? ahead ?? 0 : 0,
      behind: upstream ? behind ?? 0 : 0,
      dirtyFiles,
      lastPushAt: lastIso ? new Date(lastIso).toISOString() : null,
      total: daily.reduce((a, d) => a + d.count, 0),
      daily,
    };
  }
}

/** 오늘을 마지막으로 하는 days일치 로컬 날짜(YYYY-MM-DD) */
export function buildDays(days: number, now: Date): string[] {
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    out.push(formatLocalDate(d));
  }
  return out;
}

function formatLocalDate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function localDay(iso: string): string | null {
  const t = iso.trim();
  if (!t) return null;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : formatLocalDate(d);
}

function runGit(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-C', cwd, '-c', 'core.fsmonitor=false', '-c', 'maintenance.auto=false', ...args],
      {
        encoding: 'utf8', timeout: 5000, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' },
      },
      (err, stdout) => resolve(err ? null : stdout.trim() || null),
    );
  });
}
