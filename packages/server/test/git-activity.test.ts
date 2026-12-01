import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCoreContext } from '@devatlas/core';
import { createServerApp } from '../src/app.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function git(cwd: string, args: string[], env: Record<string, string> = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test', ...env },
  });
}

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-git-'));
  dirs.push(dir);
  const remote = path.join(dir, 'remote.git');
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  git(dir, ['init', '--bare', '-q', '-b', 'main', remote]);
  git(repo, ['init', '-q', '-b', 'main']);
  git(repo, ['remote', 'add', 'origin', remote]);
  const commit = (name: string, when: Date) => {
    fs.writeFileSync(path.join(repo, name), name);
    git(repo, ['add', name]);
    const iso = when.toISOString();
    git(repo, ['commit', '-q', '-m', name], { GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso });
  };
  const config = { dataDir: dir, dbPath: path.join(dir, 'data.db'), artifactsDir: path.join(dir, 'artifacts'), bootstrapToken: 'git-tests-only' };
  const core = createCoreContext(config);
  const project = core.projects.create({ name: 'Git fixture', rootPath: repo, sourceType: 'local' });
  return { core, project, repo, commit };
}

describe('read-only git activity', () => {
  it('counts commits on the upstream branch per day and reports ahead / dirty state without changing the repo', async () => {
    const { core, project, repo, commit } = fixture();
    const now = new Date();
    const daysAgo = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n, 12, 0, 0);
    try {
      commit('a.ts', daysAgo(2));
      commit('b.ts', daysAgo(2));
      commit('c.ts', daysAgo(0));
      git(repo, ['push', '-q', '-u', 'origin', 'main']);
      commit('local-only.ts', daysAgo(0)); // 아직 push 안 함 → 앞섬 1, push 집계 제외
      fs.writeFileSync(path.join(repo, 'dirty.ts'), 'x');
      const headBefore = git(repo, ['rev-parse', 'HEAD']).trim();

      const act = await core.git.getActivity(project, 7, now);
      expect(act.available).toBe(true);
      expect(act.branch).toBe('main');
      expect(act.upstream).toBe('origin/main');
      expect(act.ahead).toBe(1);
      expect(act.behind).toBe(0);
      expect(act.dirtyFiles).toBe(1);
      expect(act.daily).toHaveLength(7);
      expect(act.total).toBe(3);
      expect(act.daily[6]!.count).toBe(1);
      expect(act.daily[4]!.count).toBe(2);
      expect(act.lastPushAt).not.toBeNull();
      expect(git(repo, ['rev-parse', 'HEAD']).trim()).toBe(headBefore);
      expect(fs.existsSync(path.join(repo, 'dirty.ts'))).toBe(true);
    } finally {
      core.close();
    }
  });

  it('serves the summary over REST with read scope and reports non-git folders as unavailable', async () => {
    const { core, project, repo } = fixture();
    fs.rmSync(path.join(repo, '.git'), { recursive: true, force: true });
    const app = await createServerApp(core);
    const headers = { authorization: 'Bearer git-tests-only' };
    try {
      const ok = await app.inject({ method: 'GET', url: `/api/v1/projects/${project.id}/git/activity?days=30`, headers });
      expect(ok.statusCode).toBe(200);
      const body = ok.json() as { activity: { available: boolean; reason: string; daily: unknown[] } };
      expect(body.activity.daily).toHaveLength(30);
      expect(body.activity.available).toBe(false);
      expect(['not_a_git_repo']).toContain(body.activity.reason);

      expect((await app.inject({ method: 'GET', url: `/api/v1/projects/${project.id}/git/activity?days=0`, headers })).statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: `/api/v1/projects/${project.id}/git/activity?days=7x`, headers })).statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: `/api/v1/projects/${project.id}/git/activity` })).statusCode).toBe(401);
    } finally {
      await app.close();
      core.close();
    }
  });

  it('does not report the parent repository for a registered nested directory', async () => {
    const { core, repo } = fixture();
    const nested = path.join(repo, 'nested');
    fs.mkdirSync(nested);
    try {
      const project = core.projects.create({ name: 'Nested', rootPath: nested, sourceType: 'local' });
      expect(await core.git.getActivity(project, 7)).toMatchObject({ available: false, reason: 'not_a_git_repo' });
    } finally {
      core.close();
    }
  });
});
