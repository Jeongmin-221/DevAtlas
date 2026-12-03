import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCoreContext } from '@devatlas/core';
import { DEFAULT_ORCHESTRATION_SETTINGS } from '@devatlas/shared';
import { describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import {
  QuotaExceededError,
  sanitizeSensitiveOutput,
  workspaceRunnerFromEnv,
  type WorkspaceResult,
  type WorkspaceRunner,
} from '../src/workspace-runner.js';

function initTestGitRepo(dir: string): { root: string; baseCommit: string } {
  const root = fs.realpathSync(fs.mkdirSync(path.join(dir, 'repo'), { recursive: true })!);
  const git = (args: string[]) =>
    execFileSync('/usr/bin/git', args, {
      cwd: root,
      env: { PATH: '/usr/bin:/bin', HOME: dir, GIT_CONFIG_NOSYSTEM: '1' },
      encoding: 'utf8',
    }).trim();

  git(['init', '-b', 'main']);
  git(['config', 'user.name', 'Test User']);
  git(['config', 'user.email', 'test@example.com']);
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'README.md'), '# Sample Project\n');
  fs.writeFileSync(path.join(root, 'src', 'index.ts'), 'export const version = 1;\n');
  git(['add', '-A']);
  git(['commit', '-m', 'initial commit']);
  const baseCommit = git(['rev-parse', 'HEAD']);
  return { root, baseCommit };
}

function makeNewFilePatch(relPath: string, content: string): string {
  const lines = content.replace(/\n$/, '').split('\n');
  return [
    `diff --git a/${relPath} b/${relPath}`,
    'new file mode 100644',
    'index 0000000..1111111',
    '--- /dev/null',
    `+++ b/${relPath}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((l) => `+${l}`),
    '',
  ].join('\n');
}

function enrollTestDevice(core: ReturnType<typeof createCoreContext>) {
  const { code } = core.devices.createEnrollmentCode({ label: 'Test Admin', role: 'admin', createdBy: 'test' });
  const enrolled = core.devices.enrollWithCode({ code, name: 'Test Admin' });
  return { cookie: `devatlas_device=${enrolled.deviceToken}` };
}

async function waitForStatus(
  app: Awaited<ReturnType<typeof createServerApp>>,
  projectId: string,
  runId: string,
  expected: string[],
  headers: Record<string, string>,
  timeoutMs = 10_000,
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await app.inject({ url: `/api/v1/projects/${projectId}/orchestrations/${runId}`, headers });
    const body = res.json() as {
      run: {
        status: string;
        branchName: string | null;
        commitSha: string | null;
        errorMessage: string | null;
        hasPatch: boolean;
        reviewVerdict: string | null;
        reviewSummary: string | null;
        reworkCount: number;
      };
      tasks: Array<{ taskKey: string; status: string; tool: string; model: string | null; changedFiles: string[] }>;
      events: Array<{ phase: string; level: string; message: string }>;
    };
    if (expected.includes(body.run.status)) return body;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`Timed out waiting for status ${expected.join('|')}`);
}

describe('multi-agent orchestration (7-step approval, role/model settings & safety guards)', () => {
  it('runs Neon plan -> user approve -> Sol implement -> test -> Neon review -> user final commit approval', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-orch-7step-'));
    const { root, baseCommit } = initTestGitRepo(dir);
    const core = createCoreContext({
      authMode: 'disabled',
      dataDir: dir,
      dbPath: path.join(dir, 'db.sqlite'),
      artifactsDir: path.join(dir, 'artifacts'),
    });
    const project = core.projects.create({ name: 'Orch Sample', rootPath: root, sourceType: 'local' });
    const headers = enrollTestDevice(core);
    const seenCalls: Array<{ tool?: string; model?: string; readOnly?: boolean }> = [];

    const runner: WorkspaceRunner = {
      roots: new Set([root]),
      tools: ['Codex', 'Antigravity'],
      async run(_root, prompt, turn): Promise<WorkspaceResult> {
        seenCalls.push({ tool: turn?.tool, model: turn?.model, readOnly: turn?.readOnly });
        if (prompt.includes('DevAtlas Planner Agent')) {
          return {
            baseCommit,
            patch: '',
            patchTruncated: false,
            summary: JSON.stringify({
              summary: 'Sol 워커가 alpha 모듈을 구현하고 존재 여부를 테스트합니다.',
              verifyCommand: 'test -f src/alpha.ts',
              tasks: [
                {
                  key: 't1',
                  title: 'alpha 모듈 추가',
                  role: 'implement',
                  tool: 'Codex',
                  ownedPaths: ['src/alpha.ts'],
                  dependsOn: [],
                  prompt: 'Create src/alpha.ts',
                },
              ],
            }),
          };
        }
        if (prompt.includes('DevAtlas Reviewer Agent')) {
          return {
            baseCommit,
            patch: '',
            patchTruncated: false,
            summary: JSON.stringify({
              verdict: 'approved',
              summary: '테스트 통과 및 소유 경로 준수 확인 완료',
            }),
          };
        }
        return {
          baseCommit,
          patch: makeNewFilePatch('src/alpha.ts', 'export const alpha = "ok";\n'),
          patchTruncated: false,
          summary: 'src/alpha.ts 구현 완료',
        };
      },
    };

    const app = await createServerApp(core, { workspaceRunner: runner });
    try {
      // 미등록 기기는 실행 불가 (401)
      const unauthCreate = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${project.id}/orchestrations`,
        payload: { goal: '미등록 실행 시도' },
      });
      expect(unauthCreate.statusCode).toBe(401);

      // 기본 역할·모델 설정 확인
      const settingsRes = await app.inject({ url: '/api/v1/orchestration/settings', headers });
      expect(settingsRes.statusCode).toBe(200);
      const settingsBody = settingsRes.json() as { settings: typeof DEFAULT_ORCHESTRATION_SETTINGS };
      expect(settingsBody.settings.roles.planner).toEqual({ tool: 'Antigravity', model: 'gemini-4-neon-medium', enabled: true });
      expect(settingsBody.settings.roles.reviewer).toEqual({ tool: 'Antigravity', model: 'gemini-4-neon-medium', enabled: true });
      expect(settingsBody.settings.roles.mainWorker).toEqual({ tool: 'Codex', model: 'gpt-6.2-sol', enabled: true });
      expect(settingsBody.settings.roles.advancedWorker).toEqual({ tool: 'Claude Code', model: 'claude-opus-5-5', enabled: false });

      // 1단계: 계획 수립 시작 → 반드시 awaiting_approval 정지
      const created = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${project.id}/orchestrations`,
        headers,
        payload: { goal: 'alpha 모듈 추가 및 테스트' },
      });
      expect(created.statusCode).toBe(202);
      const { run: initialRun } = created.json() as { run: { id: string } };

      const planned = await waitForStatus(app, project.id, initialRun.id, ['awaiting_approval'], headers);
      expect(planned.tasks).toHaveLength(1);
      expect(planned.tasks[0]?.tool).toBe('Codex');
      expect(planned.tasks[0]?.model).toBe('gpt-6.2-sol');
      expect(seenCalls[0]).toEqual({ tool: 'Antigravity', model: 'gemini-4-neon-medium', readOnly: true });

      // 동일 프로젝트 동시 실행 차단 확인 (409)
      const dup = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${project.id}/orchestrations`,
        headers,
        payload: { goal: '중복 실행 시도' },
      });
      expect(dup.statusCode).toBe(409);

      // 2~6단계: 사용자 계획 승인 → Sol 구현 → 테스트 → Neon 검토 → awaiting_final_approval 정지
      const approved = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${project.id}/orchestrations/${initialRun.id}/approve`,
        headers,
      });
      expect(approved.statusCode).toBe(202);

      const finalWait = await waitForStatus(app, project.id, initialRun.id, ['awaiting_final_approval', 'failed'], headers);
      expect(finalWait.run.status).toBe('awaiting_final_approval');
      expect(finalWait.run.reviewVerdict).toBe('approved');
      expect(finalWait.run.reviewSummary).toContain('테스트 통과');
      expect(finalWait.run.commitSha).toBeNull();
      expect(seenCalls[1]).toEqual({ tool: 'Codex', model: 'gpt-6.2-sol', readOnly: false });
      expect(seenCalls[2]).toEqual({ tool: 'Antigravity', model: 'gemini-4-neon-medium', readOnly: true });

      const branchesBefore = execFileSync('/usr/bin/git', ['branch', '--list', 'devatlas/*'], {
        cwd: root,
        encoding: 'utf8',
      }).trim();
      expect(branchesBefore).toBe('');
      expect(fs.existsSync(path.join(root, 'src', 'alpha.ts'))).toBe(false);

      // 7단계: 사용자 최종 커밋 승인 → 로컬 브랜치 커밋 완료 (작업 트리 무변경)
      const commitRes = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${project.id}/orchestrations/${initialRun.id}/commit`,
        headers,
      });
      expect(commitRes.statusCode).toBe(200);
      const committed = commitRes.json() as { run: { status: string; branchName: string; commitSha: string } };
      expect(committed.run.status).toBe('completed');
      expect(committed.run.branchName).toMatch(/^devatlas\/orch-/);
      expect(committed.run.commitSha).toMatch(/^[0-9a-f]{40}$/);

      expect(fs.existsSync(path.join(root, 'src', 'alpha.ts'))).toBe(false);
      const alphaContent = execFileSync('/usr/bin/git', ['show', `${committed.run.branchName}:src/alpha.ts`], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(alphaContent).toContain('export const alpha = "ok"');

      // 3F 도서관 보고서 저장 확인
      const reportRes = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${project.id}/orchestrations/${initialRun.id}/save-report`,
        headers,
      });
      expect(reportRes.statusCode).toBe(201);
      expect((reportRes.json() as { item: { contentMd: string } }).item.contentMd).toContain('Reviewer 검토 결과');
    } finally {
      await app.close();
      core.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects unsupported models without fallback, enforces rework cap, aborts on quota limit, and redacts secrets', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-orch-guards-'));
    const { root, baseCommit } = initTestGitRepo(dir);
    try {
      const codexApiDir = path.join(dir, 'codex-api');
      fs.mkdirSync(codexApiDir, { mode: 0o700 });
      fs.writeFileSync(path.join(codexApiDir, 'auth.json'), JSON.stringify({ OPENAI_API_KEY: 'sk-test-payg' }), { mode: 0o600 });

      const unsafeAgyDir = path.join(dir, 'unsafe-agy');
      fs.mkdirSync(path.join(unsafeAgyDir, '.gemini', 'antigravity-cli'), { recursive: true });
      fs.mkdirSync(path.join(unsafeAgyDir, '.ssh'), { recursive: true });
      fs.chmodSync(unsafeAgyDir, 0o700);
      fs.writeFileSync(path.join(unsafeAgyDir, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'), 'tok', { mode: 0o600 });

      const envRunner = workspaceRunnerFromEnv({
        DEVATLAS_WORKSPACE_PROJECTS: dir,
        DEVATLAS_WORKSPACE_CODEX_HOME: codexApiDir,
        DEVATLAS_WORKSPACE_ANTIGRAVITY_HOME: unsafeAgyDir,
        ANTHROPIC_API_KEY: 'sk-ant-payg-should-be-blocked',
      });
      expect(envRunner?.tools ?? []).toEqual([]);

      expect(sanitizeSensitiveOutput('Bearer abcdef12345 sk-ant-secretkey123456')).not.toContain('abcdef12345');
      expect(sanitizeSensitiveOutput('Bearer abcdef12345 sk-ant-secretkey123456')).not.toContain('sk-ant-secretkey123456');

      const core = createCoreContext({
        authMode: 'disabled',
        dataDir: dir,
        dbPath: path.join(dir, 'db.sqlite'),
        artifactsDir: path.join(dir, 'artifacts'),
      });
      const project = core.projects.create({ name: 'Guard Sample', rootPath: root, sourceType: 'local' });
      const headers = enrollTestDevice(core);
      let mode: 'normal' | 'quota' = 'normal';

      const runner: WorkspaceRunner = {
        roots: new Set([root]),
        tools: ['Codex', 'Antigravity'],
        async run(_root, prompt): Promise<WorkspaceResult> {
          if (prompt.includes('DevAtlas Planner Agent')) {
            return {
              baseCommit,
              patch: '',
              patchTruncated: false,
              summary: JSON.stringify({
                summary: '테스트 계획',
                tasks: [
                  { key: 't1', title: '작업 1', role: 'implement', tool: 'Codex', ownedPaths: ['src/a.ts'], dependsOn: [], prompt: 'a' },
                  { key: 't2', title: '작업 2', role: 'implement', tool: 'Codex', ownedPaths: ['src/b.ts'], dependsOn: ['t1'], prompt: 'b' },
                ],
              }),
            };
          }
          if (prompt.includes('DevAtlas Reviewer Agent')) {
            return {
              baseCommit,
              patch: '',
              patchTruncated: false,
              summary: JSON.stringify({ verdict: 'changes_requested', summary: '보완 필요' }),
            };
          }
          if (mode === 'quota') {
            throw new QuotaExceededError('Codex');
          }
          return {
            baseCommit,
            patch: makeNewFilePatch(prompt.includes('[t1]') ? 'src/a.ts' : 'src/b.ts', 'export const x = 1;\n'),
            patchTruncated: false,
            summary: 'ok',
          };
        },
      };

      const app = await createServerApp(core, { workspaceRunner: runner });
      try {
        const badSettings = structuredClone(DEFAULT_ORCHESTRATION_SETTINGS);
        badSettings.roles.mainWorker.model = 'gpt-999-nonexistent';
        const badRes = await app.inject({
          method: 'PUT',
          url: '/api/v1/orchestration/settings',
          headers,
          payload: badSettings,
        });
        expect(badRes.statusCode).toBe(400);

        const created = await app.inject({
          method: 'POST',
          url: `/api/v1/projects/${project.id}/orchestrations`,
          headers,
          payload: { goal: '재작업 제한 테스트', maxReworks: 1 },
        });
        const runId = (created.json() as { run: { id: string } }).run.id;
        await waitForStatus(app, project.id, runId, ['awaiting_approval'], headers);
        await app.inject({ method: 'POST', url: `/api/v1/projects/${project.id}/orchestrations/${runId}/approve`, headers });
        await waitForStatus(app, project.id, runId, ['awaiting_final_approval'], headers);

        const rework1 = await app.inject({
          method: 'POST',
          url: `/api/v1/projects/${project.id}/orchestrations/${runId}/rework`,
          headers,
          payload: { feedback: '수정 반영' },
        });
        expect(rework1.statusCode).toBe(202);
        await waitForStatus(app, project.id, runId, ['awaiting_approval'], headers);
        await app.inject({ method: 'POST', url: `/api/v1/projects/${project.id}/orchestrations/${runId}/approve`, headers });
        await waitForStatus(app, project.id, runId, ['awaiting_final_approval'], headers);

        const rework2 = await app.inject({
          method: 'POST',
          url: `/api/v1/projects/${project.id}/orchestrations/${runId}/rework`,
          headers,
        });
        expect(rework2.statusCode).toBe(409);

        await app.inject({ method: 'POST', url: `/api/v1/projects/${project.id}/orchestrations/${runId}/cancel`, headers });

        mode = 'quota';
        const qCreated = await app.inject({
          method: 'POST',
          url: `/api/v1/projects/${project.id}/orchestrations`,
          headers,
          payload: { goal: '사용량 한도 중단 테스트' },
        });
        const qRunId = (qCreated.json() as { run: { id: string } }).run.id;
        await waitForStatus(app, project.id, qRunId, ['awaiting_approval'], headers);
        await app.inject({ method: 'POST', url: `/api/v1/projects/${project.id}/orchestrations/${qRunId}/approve`, headers });
        const qFailed = await waitForStatus(app, project.id, qRunId, ['failed'], headers);
        expect(qFailed.run.errorMessage).toContain('사용량 한도');
        expect(qFailed.tasks.find((t) => t.taskKey === 't2')?.status).toBe('cancelled');

        // active 엔드포인트의 recentFinished에 실제 최종 상태(failed / cancelled)가 정확히 노출되는지 확인
        const activeRes = await app.inject({ url: '/api/v1/orchestrations/active', headers });
        expect(activeRes.statusCode).toBe(200);
        const activeBody = activeRes.json() as {
          runs: unknown[];
          recentFinished: Array<{ id: string; status: string }>;
        };
        expect(activeBody.runs).toEqual([]);
        expect(activeBody.recentFinished.find((r) => r.id === qRunId)?.status).toBe('failed');
        expect(activeBody.recentFinished.find((r) => r.id === runId)?.status).toBe('cancelled');

        // 세션 이름 변경 (PATCH) 및 종료된 세션 삭제 (DELETE)
        const renamed = await app.inject({
          method: 'PATCH',
          url: `/api/v1/projects/${project.id}/orchestrations/${qRunId}`,
          headers,
          payload: { title: '한도 테스트 세션' },
        });
        expect(renamed.statusCode).toBe(200);
        expect((renamed.json() as { run: { title: string } }).run.title).toBe('한도 테스트 세션');

        const deleted = await app.inject({
          method: 'DELETE',
          url: `/api/v1/projects/${project.id}/orchestrations/${qRunId}`,
          headers,
        });
        expect(deleted.statusCode).toBe(200);
        expect((await app.inject({ url: `/api/v1/projects/${project.id}/orchestrations/${qRunId}`, headers })).statusCode).toBe(404);
      } finally {
        await app.close();
        core.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
