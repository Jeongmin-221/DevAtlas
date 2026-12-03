import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCoreContext } from '@devatlas/core';
import { createServerApp } from '../src/app.js';
import { classifyUserRequest, evaluateStrictReview } from '../src/session-engine.js';
import type { WorkspaceRunner } from '../src/workspace-runner.js';

const tempDirs: string[] = [];

function createTempGitRepo(): { repoDir: string; baseCommit: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-aisess-repo-'));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'README.md'), '# Sample App\nInitial feature\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });
  const baseCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  return { repoDir: fs.realpathSync(dir), baseCommit };
}

function makeUnifiedPatch(oldLine: string, newLine: string): string {
  return [
    'diff --git a/README.md b/README.md',
    'index 1111111..2222222 100644',
    '--- a/README.md',
    '+++ b/README.md',
    '@@ -1,2 +1,2 @@',
    ' # Sample App',
    `-${oldLine}`,
    `+${newLine}`,
    '',
  ].join('\n');
}

async function waitUntil(fn: () => Promise<boolean>, timeoutMs = 6000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error('Timed out waiting for condition');
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Supervisor request classification & strict Reviewer', () => {
  it('routes read-only questions, edits, rework, commit, and complex tasks accurately', () => {
    const q1 = classifyUserRequest({
      message: '이거 뭐 하는 프로젝트야?',
      mode: 'auto',
      hasHistory: false,
      hasWorkingChanges: false,
    });
    expect(q1.intent).toBe('project_explain');
    expect(q1.executionMode).toBe('readonly_research');
    expect(q1.isWriteOperation).toBe(false);
    expect(q1.dispatchesRobot).toBe(false);

    const q2 = classifyUserRequest({
      message: '주요 기능은 뭐야?',
      mode: 'auto',
      hasHistory: true,
      hasWorkingChanges: false,
      lastRunIntent: 'project_explain',
    });
    expect(q2.executionMode).toBe('readonly_research');
    expect(q2.isWriteOperation).toBe(false);
    expect(q2.dispatchesRobot).toBe(false);

    const q3 = classifyUserRequest({
      message: '그중 하나를 개선해 줘.',
      mode: 'auto',
      hasHistory: true,
      hasWorkingChanges: false,
      lastRunIntent: 'project_explain',
    });
    expect(q3.intent).toBe('small_edit');
    expect(q3.executionMode).toBe('single_worker');
    expect(q3.isWriteOperation).toBe(true);
    expect(q3.dispatchesRobot).toBe(true);

    const q4 = classifyUserRequest({
      message: '아니, 그 방향 말고 이렇게 해 줘.',
      mode: 'auto',
      hasHistory: true,
      hasWorkingChanges: true,
      lastRunIntent: 'small_edit',
      lastRunWasWrite: true,
    });
    expect(q4.intent).toBe('rework');
    expect(q4.executionMode).toBe('single_worker');
    expect(q4.isWriteOperation).toBe(true);
    expect(q4.dispatchesRobot).toBe(true);

    const q5 = classifyUserRequest({
      message: '이제 커밋해 줘.',
      mode: 'auto',
      hasHistory: true,
      hasWorkingChanges: true,
      lastRunIntent: 'rework',
    });
    expect(q5.intent).toBe('commit_request');
    expect(q5.executionMode).toBe('commit_flow');
    expect(q5.dispatchesRobot).toBe(false);

    const q6 = classifyUserRequest({
      message: '먼저 계획을 세우고 DB 마이그레이션 및 프론트엔드 전체를 설계하고 구현해 줘.',
      mode: 'auto',
      hasHistory: false,
      hasWorkingChanges: false,
    });
    expect(q6.intent).toBe('complex_dev');
    expect(q6.executionMode).toBe('multi_agent');
    expect(q6.dispatchesRobot).toBe(true);
  });

  it('prevents Reviewer from rubber-stamping empty diffs or unfulfilled requests', () => {
    const emptyDiff = evaluateStrictReview(
      JSON.stringify({ verdict: 'approved', requestFulfilled: true, summary: '문제가 없어 보입니다.' }),
      { verifyOk: true, hasChanges: false, expectCodeChanges: true, failedTaskCount: 0 },
    );
    expect(emptyDiff.verdict).toBe('changes_requested');
    expect(emptyDiff.requestFulfilled).toBe(false);

    const unfulfilled = evaluateStrictReview(
      JSON.stringify({ verdict: 'approved', requestFulfilled: false, summary: '핵심 요구사항이 누락됨', missingItems: ['로그인 검증'] }),
      { verifyOk: true, hasChanges: true, expectCodeChanges: true, failedTaskCount: 0 },
    );
    expect(unfulfilled.verdict).toBe('changes_requested');
    expect(unfulfilled.summary).toContain('로그인 검증');
  });
});

describe('Unified AI conversation session end-to-end flow', () => {
  it('supports explain -> follow-up -> edit -> rework -> commit -> non-blocking chat in ONE session', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-aisess-data-'));
    tempDirs.push(dataDir);
    const { repoDir, baseCommit } = createTempGitRepo();

    const core = createCoreContext({
      authMode: 'disabled',
      deviceAuthEnabled: false,
      dataDir,
      dbPath: path.join(dataDir, 'devatlas.db'),
      artifactsDir: path.join(dataDir, 'artifacts'),
    });
    const project = core.projects.create({ name: 'SampleApp', slug: 'sample-app', rootPath: repoDir, sourceType: 'local' });

    const calls: Array<{
      tool?: string;
      readOnly?: boolean;
      prompt: string;
      resumeSessionId?: string | null;
      hasPreviousPatch: boolean;
    }> = [];

    const agyUuid = '11111111-2222-4333-8444-555555555555';
    const codexUuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const patchV1 = makeUnifiedPatch('Initial feature', 'Improved feature v1');
    const patchV2 = makeUnifiedPatch('Initial feature', 'Improved feature v2 (user direction)');

    const mockRunner: WorkspaceRunner = {
      roots: new Set([repoDir]),
      tools: ['Antigravity', 'Codex'],
      run: async (_root, prompt, turn) => {
        calls.push({
          tool: turn?.tool,
          readOnly: turn?.readOnly,
          prompt,
          resumeSessionId: turn?.resumeSessionId,
          hasPreviousPatch: Boolean(turn?.previous?.patch?.trim()),
        });
        if (turn?.tool === 'Antigravity') {
          if (prompt.includes('주요 기능')) {
            return { summary: '핵심 기능은 샘플 문서 관리와 빠른 검색입니다.', patch: '', baseCommit, patchTruncated: false, cliSessionId: agyUuid };
          }
          if (prompt.includes('방금 바꾼 파일')) {
            return { summary: '방금 수정한 파일은 README.md입니다.', patch: '', baseCommit, patchTruncated: false, cliSessionId: agyUuid };
          }
          return { summary: '이 프로젝트는 SampleApp 예제 저장소입니다.', patch: '', baseCommit, patchTruncated: false, cliSessionId: agyUuid };
        }
        if (prompt.includes('그 방향 말고')) {
          return { summary: '요청하신 새 방향으로 README.md를 다시 수정했습니다.', patch: patchV2, baseCommit, patchTruncated: false, cliSessionId: codexUuid };
        }
        return { summary: 'README.md 기능을 개선했습니다.', patch: patchV1, baseCommit, patchTruncated: false, cliSessionId: codexUuid };
      },
    };

    const app = await createServerApp(core, { workspaceRunner: mockRunner });
    try {
      // 1. 세션 생성
      const createRes = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${project.id}/ai-sessions`,
        payload: { mode: 'auto' },
      });
      expect(createRes.statusCode).toBe(201);
      const sessionId = createRes.json().session.id as string;

      const getDetail = async () => {
        const r = await app.inject({ method: 'GET', url: `/api/v1/projects/${project.id}/ai-sessions/${sessionId}` });
        expect(r.statusCode).toBe(200);
        return r.json();
      };

      const sendAndWait = async (content: string) => {
        const res = await app.inject({
          method: 'POST',
          url: `/api/v1/projects/${project.id}/ai-sessions/${sessionId}/messages`,
          payload: { content },
        });
        expect(res.statusCode).toBe(202);
        const runId = res.json().run.id as string;
        await waitUntil(async () => {
          const detail = await getDetail();
          const target = detail.runs.find((r: { id: string }) => r.id === runId);
          return target && ['completed', 'awaiting_approval', 'failed', 'cancelled'].includes(target.status);
        });
        return getDetail();
      };

      // Turn 1: 프로젝트 설명 (읽기 전용, 승인 없음, 로봇 파견 없음)
      const d1 = await sendAndWait('이거 뭐 하는 프로젝트야?');
      expect(d1.runs).toHaveLength(1);
      expect(d1.runs[0].intent).toBe('project_explain');
      expect(d1.runs[0].dispatchesRobot).toBe(false);
      expect(d1.approvals).toHaveLength(0);
      expect(d1.session.providerSessions.Antigravity.cliSessionId).toBe(agyUuid);
      expect(d1.session.id).not.toBe(agyUuid);

      // Turn 2: 후속 질문 (네이티브 세션 재개 + 동일 세션 유지)
      const d2 = await sendAndWait('주요 기능은 뭐야?');
      expect(d2.runs).toHaveLength(2);
      expect(calls[1]?.resumeSessionId).toBe(agyUuid);
      expect(calls[1]?.readOnly).toBe(true);
      expect(d2.approvals).toHaveLength(0);

      // Turn 3: 코드 개선 (Codex 워커 직접 실행, 로봇 파견 ON, 불필요한 커밋 승인 없음)
      const d3 = await sendAndWait('그중 하나를 개선해 줘.');
      expect(d3.runs).toHaveLength(3);
      expect(d3.runs[2].tool).toBe('Codex');
      expect(d3.runs[2].dispatchesRobot).toBe(true);
      expect(calls[2]?.readOnly).toBe(false);
      expect(calls[2]?.prompt).toContain('SampleApp');
      expect(d3.session.workingChangedFiles).toEqual(['README.md']);
      expect(d3.approvals).toHaveLength(0);

      // Turn 4: 방향 수정 재작업 (직전 패치와 문맥 전달)
      const d4 = await sendAndWait('아니, 그 방향 말고 이렇게 해 줘.');
      expect(d4.runs).toHaveLength(4);
      expect(d4.runs[3].intent).toBe('rework');
      expect(calls[3]?.hasPreviousPatch).toBe(true);
      expect(calls[3]?.resumeSessionId).toBe(codexUuid);
      expect(d4.session.workingChangedFiles).toEqual(['README.md']);

      // Turn 5: 커밋 요청 -> targeted git_commit 승인 생성
      const d5 = await sendAndWait('이제 커밋해 줘.');
      expect(d5.approvals).toHaveLength(1);
      expect(d5.approvals[0].kind).toBe('git_commit');
      expect(d5.approvals[0].status).toBe('pending');

      // Turn 6: 커밋 승인 대기 중에도 후속 대화 차단 없이 정상 응답!
      const d6 = await sendAndWait('방금 바꾼 파일이 뭐였지?');
      expect(d6.runs).toHaveLength(6);
      expect(d6.runs[5].status).toBe('completed');
      expect(d6.approvals[0].status).toBe('pending');

      // 커밋 승인 -> 실제 로컬 브랜치(devatlas/sess-*)에 커밋 확인 (원격 push 없음)
      const approveRes = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${project.id}/ai-sessions/${sessionId}/approvals/${d5.approvals[0].id}`,
        payload: { decision: 'approve' },
      });
      expect(approveRes.statusCode).toBe(200);
      const afterCommit = await getDetail();
      expect(afterCommit.session.workingChangedFiles).toEqual([]);
      expect(afterCommit.session.hasWorkingPatch).toBe(false);
      expect(afterCommit.session.lastCommitSha).toBeTruthy();

      const branchRef = execFileSync('git', ['rev-parse', `refs/heads/${afterCommit.session.workingBranchName}`], {
        cwd: repoDir,
        encoding: 'utf8',
      }).trim();
      expect(branchRef).toBe(afterCommit.session.lastCommitSha);

      // 변경사항이 없는 상태에서 다시 커밋 요청 -> 불필요한 승인 카드 생성 안 함
      const d7 = await sendAndWait('이제 커밋해 줘.');
      expect(d7.approvals).toHaveLength(1);
      expect(d7.messages[d7.messages.length - 1].content).toContain('변경사항이 없습니다');

      // 모든 턴이 단 하나의 세션에서 이어졌는지 최종 확인
      const listRes = await app.inject({ method: 'GET', url: `/api/v1/projects/${project.id}/ai-sessions` });
      expect(listRes.json().sessions).toHaveLength(1);
    } finally {
      await app.close();
      core.close();
    }
  });

  it('queues follow-up messages cleanly while a run is actively executing', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-aisess-queue-'));
    tempDirs.push(dataDir);
    const { repoDir, baseCommit } = createTempGitRepo();

    const core = createCoreContext({
      authMode: 'disabled',
      deviceAuthEnabled: false,
      dataDir,
      dbPath: path.join(dataDir, 'devatlas.db'),
      artifactsDir: path.join(dataDir, 'artifacts'),
    });
    const project = core.projects.create({ name: 'QueueApp', slug: 'queue-app', rootPath: repoDir, sourceType: 'local' });

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    let turnIndex = 0;

    const mockRunner: WorkspaceRunner = {
      roots: new Set([repoDir]),
      tools: ['Antigravity', 'Codex'],
      run: async (_root, prompt) => {
        turnIndex += 1;
        if (turnIndex === 1) {
          await firstGate;
          return { summary: '첫 번째 응답 완료', patch: '', baseCommit, patchTruncated: false };
        }
        return { summary: `두 번째 응답 완료 (이전 문맥 포함: ${prompt.includes('첫 번째 응답 완료')})`, patch: '', baseCommit, patchTruncated: false };
      },
    };

    const app = await createServerApp(core, { workspaceRunner: mockRunner });
    try {
      const created = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${project.id}/ai-sessions`,
        payload: { mode: 'auto' },
      });
      const sessionId = created.json().session.id as string;

      const r1 = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${project.id}/ai-sessions/${sessionId}/messages`,
        payload: { content: '이거 뭐 하는 프로젝트야?' },
      });
      expect(r1.statusCode).toBe(202);
      expect(r1.json().queued).toBe(false);

      // 첫 번째 실행이 끝나기 전에 두 번째 메시지 전송 -> 409 차단이 아니라 대기열 적재!
      const r2 = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${project.id}/ai-sessions/${sessionId}/messages`,
        payload: { content: '주요 기능은 뭐야?' },
      });
      expect(r2.statusCode).toBe(202);
      expect(r2.json().queued).toBe(true);

      releaseFirst();

      await waitUntil(async () => {
        const d = (await app.inject({ method: 'GET', url: `/api/v1/projects/${project.id}/ai-sessions/${sessionId}` })).json();
        return d.runs.length === 2 && d.runs.every((r: { status: string }) => r.status === 'completed');
      });

      const finalDetail = (await app.inject({ method: 'GET', url: `/api/v1/projects/${project.id}/ai-sessions/${sessionId}` })).json();
      expect(finalDetail.messages[finalDetail.messages.length - 1].content).toContain('이전 문맥 포함: true');
    } finally {
      await app.close();
      core.close();
    }
  });
});
