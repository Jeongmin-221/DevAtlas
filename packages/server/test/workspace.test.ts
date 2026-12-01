import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCoreContext } from '@devatlas/core';
import { WORKSPACE_ORDER_PREFIX } from '@devatlas/shared';
import { describe, expect, it, vi } from 'vitest';
import { createServerApp } from '../src/app.js';
import { workspaceRunnerFromEnv, type WorkspaceResult } from '../src/workspace-runner.js';

async function fixture(enabled: boolean) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-workspace-test-'));
  const root = fs.realpathSync(fs.mkdirSync(path.join(dir, 'repo'), { recursive: true })!);
  const otherRoot = fs.realpathSync(fs.mkdirSync(path.join(dir, 'other'), { recursive: true })!);
  const config = { authMode: 'disabled' as const, dataDir: dir, dbPath: path.join(dir, 'db'), artifactsDir: path.join(dir, 'artifacts') };
  const core = createCoreContext(config);
  const project = core.projects.create({ name: 'Sandbox project', rootPath: root, sourceType: 'local' });
  const other = core.projects.create({ name: 'Other project', rootPath: otherRoot, sourceType: 'local' });
  const makeOrder = (projectId = project.id, tool = 'Codex') =>
    core.sessions.create(projectId, { name: '작업', description: `${WORKSPACE_ORDER_PREFIX}${tool}\n\n테스트 작성` });
  const session = makeOrder();
  const token = 'workspace-owner-mock-token-unique-123';
  let finish!: (value: WorkspaceResult) => void;
  const result = { summary: 'Test result', patch: 'diff from isolated workspace', patchTruncated: false, baseCommit: 'abcd' };
  const run = vi.fn(() => new Promise<WorkspaceResult>((resolve) => { finish = resolve; }));
  const app = await createServerApp(core, { workspaceRunner: enabled ? { token, roots: new Set([root]), run } : null });
  const url = (id = session.id, projectId = project.id) => `/api/v1/projects/${projectId}/sessions/${id}/workspace-run`;
  const headers = { 'x-devatlas-execution-token': token };
  const start = (target = url(), rev = session.revision, auth: Record<string, string> = headers) =>
    app.inject({ method: 'POST', url: target, headers: auth, payload: { expectedRevision: rev } });
  return {
    app, core, project, other, session, root, result, run, url, headers, start, makeOrder,
    complete: () => finish(result),
    close: async () => { await app.close(); core.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

describe('manual workspace execution', () => {
  it('keeps Claude API credentials out of the production workspace runner', () => {
    const runner = workspaceRunnerFromEnv({
      DEVATLAS_WORKSPACE_EXECUTION_TOKEN: 'fixture-execution-key-1234567890abcdef',
      DEVATLAS_WORKSPACE_PROJECTS: '/tmp/devatlas-project',
      DEVATLAS_WORKSPACE_CLAUDE_BIN: '/usr/bin/true',
      DEVATLAS_WORKSPACE_CLAUDE_API_KEY: 'fixture-non-secret',
    });
    expect(runner?.tools ?? []).toEqual([]);
  });

  it('requires operator configuration and preserves the ordinary session API', async () => {
    const f = await fixture(false);
    try {
      expect((await f.app.inject('/api/v1/workspace/capabilities')).json()).toEqual({ tools: [] });
      expect((await f.start()).statusCode).toBe(503);
      expect((await f.app.inject(f.url().replace('/workspace-run', ''))).statusCode).toBe(200);
      expect(f.run).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it('checks the owner key, project permission, tool, session status and exact revision', async () => {
    const f = await fixture(true);
    try {
      expect((await f.start(f.url(), 1, {})).statusCode).toBe(403);
      expect((await f.start(f.url(), 1, { 'x-devatlas-execution-token': 'incorrect' })).statusCode).toBe(403);
      expect((await f.start(f.url(f.session.id, f.other.id))).statusCode).toBe(404);
      expect((await f.start(f.url(f.makeOrder(f.other.id).id, f.other.id))).statusCode).toBe(403);
      expect((await f.start(f.url(f.makeOrder(f.project.id, 'Claude Code').id))).statusCode).toBe(422);
      const closed = f.core.sessions.update(f.project.id, f.session.id, { expectedRevision: 1, status: 'closed' })!;
      expect((await f.start()).statusCode).toBe(409);
      expect((await f.start(f.url(), closed.revision)).statusCode).toBe(422);
      expect((await f.app.inject(f.url())).statusCode).toBe(403);
      expect(f.run).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it('runs the selected order once, keeps results private and retains the result in the job history', async () => {
    const f = await fixture(true);
    try {
      const started = await f.start();
      expect(started.statusCode).toBe(202);
      const id = started.json().run.id;
      expect(f.run).toHaveBeenCalledExactlyOnceWith(f.root, '테스트 작성');
      expect((await f.start()).statusCode).toBe(409);
      expect((await f.app.inject(`/api/v1/jobs/${id}`)).statusCode).toBe(404);
      expect((await f.app.inject(`/api/v1/jobs/${id}/events`)).statusCode).toBe(404);
      expect((await f.app.inject(`/api/v1/projects/${f.project.id}/overview`)).json().recentJobs).toEqual([]);
      f.complete();
      await vi.waitFor(async () => {
        const response = await f.app.inject({ url: f.url(), headers: f.headers });
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.json()).toMatchObject({ run: { id, status: 'completed', result: f.result } });
      });
      expect((await f.app.inject(f.url())).statusCode).toBe(403);
      expect(f.run).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  });
});

describe('private workspace conversations', () => {
  it('streams protected drafts, preserves tool and history across turns, and keeps legacy job routes private', async () => {
    const f = await fixture(true);
    await f.app.close();
    const tools = ['Codex', 'Claude Code'] as const;
    const calls: Array<{ prompt: string; tool?: string; previous?: WorkspaceResult }> = [];
    let finish!: (value: WorkspaceResult) => void;
    const app = await createServerApp(f.core, {
      workspaceRunner: {
        token: f.headers['x-devatlas-execution-token'],
        roots: new Set([f.root]),
        tools,
        run: (_root, prompt, turn) => {
          calls.push({ prompt, tool: turn?.tool, previous: turn?.previous });
          turn?.onUpdate?.('중간 응답');
          return new Promise((resolve) => { finish = resolve; });
        },
      },
    });
    const root = `/api/v1/projects/${f.project.id}/workspace-chats`;
    const other = `/api/v1/projects/${f.other.id}/workspace-chats`;
    try {
      expect((await app.inject(root)).statusCode).toBe(403);
      const create = await app.inject({ method: 'POST', url: root, headers: f.headers, payload: { name: '대화', tool: 'Claude Code' } });
      expect(create.statusCode).toBe(201);
      const { id } = create.json().chat;
      const turns = root + '/' + id + '/turns';
      const send = (message: string, requestId: string) =>
        app.inject({ method: 'POST', url: turns, headers: f.headers, payload: { message, requestId } });
      const first = await send('첫 작업', '39da7996-f7fd-447f-bc32-8c16169da532');
      expect(first.statusCode).toBe(202);
      const jobId = first.json().id;
      expect((await send('첫 작업', '39da7996-f7fd-447f-bc32-8c16169da532')).json().id).toBe(jobId);
      expect((await send('아직 실행 중', '89415a06-8434-41eb-a3ec-1a75ba91ad91')).statusCode).toBe(409);
      expect((await app.inject(turns)).statusCode).toBe(403);
      expect((await app.inject({ url: other + '/' + id + '/turns', headers: f.headers })).statusCode).toBe(404);
      expect((await app.inject({ url: turns, headers: f.headers })).json().turns).toMatchObject([
        { id: jobId, message: '첫 작업', answer: '중간 응답', status: 'running' },
      ]);
      expect(await app.inject(`/api/v1/jobs/${jobId}`).then((r) => r.statusCode)).toBe(404);
      finish(f.result);
      await vi.waitFor(() => expect(f.core.jobs.getById(jobId)?.status).toBe('completed'));
      expect((await app.inject({ url: turns + '/' + jobId + '/patch', headers: f.headers })).json()).toEqual({
        patch: f.result.patch, baseCommit: f.result.baseCommit,
      });
      expect((await app.inject(turns + '/' + jobId + '/patch')).statusCode).toBe(403);
      const next = await send('앞 작업의 다음 단계', '1c6ba500-8089-4aaf-947f-c2afd96bc8d2');
      expect(next.statusCode).toBe(202);
      expect(calls[1]).toMatchObject({ tool: 'Claude Code', previous: f.result });
      expect(calls[1]?.prompt).toContain('첫 작업');
      expect(calls[1]?.prompt).toContain('앞 작업의 다음 단계');
      finish({ ...f.result, summary: '다음 답변' });
      await vi.waitFor(() => expect(f.core.jobs.getById(next.json().id)?.status).toBe('completed'));
      await app.close();

      const reopened = await createServerApp(f.core, {
        workspaceRunner: { token: f.headers['x-devatlas-execution-token'], roots: new Set([f.root]), tools, run: f.run },
      });
      try {
        const after = await reopened.inject({ url: turns, headers: f.headers });
        expect(after.json().turns.map((turn: { answer: string }) => turn.answer)).toEqual(['Test result', '다음 답변']);
      } finally {
        await reopened.close();
      }
    } finally {
      await app.close();
      await f.close();
    }
  });
});
