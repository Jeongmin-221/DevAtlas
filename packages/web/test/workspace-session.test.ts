import { describe, expect, it } from 'vitest';
import type { OrchestrationRun, WorkspaceChat } from '@devatlas/shared';
import type { RecentFinishedOrchestration, WorkspaceProjectSummary } from '../src/api/client';
import { resolveLlmProfile, resolveResidentRunForTool } from '../src/features/workspace/dispatch-robot';
import type { StationRun } from '../src/features/workspace/station-store';
import { resolveStationDeparture } from '../src/features/workspace/useOrchestrationStationSync';
import {
  buildProjectSessionGroups,
  deriveTitleFromPrompt,
  parseDiffSummary,
  parseStationSessionKey,
} from '../src/features/workspace/workspace-session-model';

describe('resolveStationDeparture (HQ/WorldMap status bug fix)', () => {
  const recentFinished: RecentFinishedOrchestration[] = [
    {
      id: 'orch_fail',
      projectId: 'p1',
      title: '실패한 작업',
      goal: '실패한 작업',
      orchestratorTool: 'Antigravity',
      status: 'failed',
      finishedAt: '2026-12-02T18:00:00.000Z',
      tasks: [
        { id: 't1', taskKey: 't1', title: '구현', tool: 'Codex', status: 'failed' },
        { id: 't2', taskKey: 't2', title: '테스트', tool: 'Codex', status: 'cancelled' },
      ],
    },
    {
      id: 'orch_cancel',
      projectId: 'p1',
      title: '중단한 작업',
      goal: '중단한 작업',
      orchestratorTool: 'Antigravity',
      status: 'cancelled',
      finishedAt: '2026-12-02T18:01:00.000Z',
      tasks: [],
    },
    {
      id: 'orch_ok',
      projectId: 'p1',
      title: '완료된 작업',
      goal: '완료된 작업',
      orchestratorTool: 'Antigravity',
      status: 'completed',
      finishedAt: '2026-12-02T18:02:00.000Z',
      tasks: [{ id: 't3', taskKey: 't1', title: '구현', tool: 'Codex', status: 'completed' }],
    },
  ];

  it('marks failed runs and failed tasks as failed instead of completed', () => {
    expect(resolveStationDeparture('orch:orch_fail', [], recentFinished)).toEqual({
      action: 'update',
      status: 'failed',
    });
    expect(resolveStationDeparture('orch:orch_fail:t1', [], recentFinished)).toEqual({
      action: 'update',
      status: 'failed',
    });
    expect(resolveStationDeparture('orch:orch_fail:t2', [], recentFinished)).toEqual({
      action: 'update',
      status: 'interrupted',
    });
  });

  it('marks cancelled runs as interrupted and completed runs as completed', () => {
    expect(resolveStationDeparture('orch:orch_cancel', [], recentFinished)).toEqual({
      action: 'update',
      status: 'interrupted',
    });
    expect(resolveStationDeparture('orch:orch_ok', [], recentFinished)).toEqual({
      action: 'update',
      status: 'completed',
    });
    expect(resolveStationDeparture('orch:orch_ok:t3', [], recentFinished)).toEqual({
      action: 'update',
      status: 'completed',
    });
  });

  it('removes unknown or deleted runs instead of falsely marking them completed', () => {
    expect(resolveStationDeparture('orch:orch_deleted', [], recentFinished)).toEqual({
      action: 'remove',
    });
  });

  it('resolves single-AI chat final statuses accurately without faking completed on failed/interrupted', () => {
    const chats: WorkspaceChat[] = [
      {
        id: 'c_fail',
        projectId: 'p1',
        name: '실패 대화',
        tool: 'Antigravity',
        model: 'gemini-4-neon-medium',
        cliSessionId: null,
        resumeMode: 'cli_native',
        latestStatus: 'failed',
        createdAt: '2026-12-03T00:00:00.000Z',
        updatedAt: '2026-12-03T00:01:00.000Z',
      },
      {
        id: 'c_stop',
        projectId: 'p1',
        name: '중단 대화',
        tool: 'Codex',
        model: 'gpt-6.2-sol',
        cliSessionId: null,
        resumeMode: 'history_replay',
        latestStatus: 'interrupted',
        createdAt: '2026-12-03T00:00:00.000Z',
        updatedAt: '2026-12-03T00:01:00.000Z',
      },
      {
        id: 'c_ok',
        projectId: 'p1',
        name: '완료 대화',
        tool: 'Antigravity',
        model: 'gemini-4-neon-medium',
        cliSessionId: null,
        resumeMode: 'cli_native',
        latestStatus: 'completed',
        createdAt: '2026-12-03T00:00:00.000Z',
        updatedAt: '2026-12-03T00:01:00.000Z',
      },
    ];
    expect(resolveStationDeparture('chat:c_fail', [], [], chats)).toEqual({ action: 'update', status: 'failed' });
    expect(resolveStationDeparture('chat:c_stop', [], [], chats)).toEqual({ action: 'update', status: 'interrupted' });
    expect(resolveStationDeparture('chat:c_ok', [], [], chats)).toEqual({ action: 'update', status: 'completed' });
    expect(resolveStationDeparture('chat:c_missing', [], [], chats)).toEqual({ action: 'remove' });
  });
});

describe('dispatch-robot LLM resident & affiliation mapping', () => {
  it('maps each LLM tool to distinct resident identity and accent color', () => {
    expect(resolveLlmProfile('Antigravity').name).toBe('Neon');
    expect(resolveLlmProfile('Codex').name).toBe('Sol');
    expect(resolveLlmProfile('Claude Code').name).toBe('Opus');
    expect(resolveLlmProfile('Antigravity').accent).not.toBe(resolveLlmProfile('Codex').accent);
    expect(resolveLlmProfile('Codex').accent).not.toBe(resolveLlmProfile('Claude Code').accent);
  });

  it('prioritizes active running jobs for resident LLM status across concurrent tasks', () => {
    const runs: Record<string, StationRun> = {
      'orch:1:t1': { sessionId: 'orch:1:t1', projectId: 'p1', title: '완료 작업', tool: 'Codex', status: 'completed', seenAt: 10 },
      'orch:2:t1': { sessionId: 'orch:2:t1', projectId: 'p2', title: '실행 작업', tool: 'Codex', status: 'running', seenAt: 20 },
      'chat:1': { sessionId: 'chat:1', projectId: 'p1', title: '실패 대화', tool: 'Antigravity', status: 'failed', seenAt: 30 },
    };
    expect(resolveResidentRunForTool('Codex', runs)?.sessionId).toBe('orch:2:t1');
    expect(resolveResidentRunForTool('Antigravity', runs)?.status).toBe('failed');
    expect(resolveResidentRunForTool('Claude Code', runs)).toBeNull();
  });
});

describe('workspace-session-model', () => {
  const projects: WorkspaceProjectSummary[] = [
    { id: 'p1', slug: 'devatlas', name: 'DevAtlas', canRun: true },
    { id: 'p2', slug: 'blog', name: 'Personal Blog', canRun: true },
  ];

  const runs: OrchestrationRun[] = [
    {
      id: 'orch_1',
      projectId: 'p1',
      title: '작업공간 리디자인',
      goal: '작업공간 UI 전면 리디자인',
      orchestratorTool: 'Antigravity',
      workerTools: ['Codex'],
      status: 'awaiting_approval',
      branchName: 'devatlas/orch-1',
      baseCommit: null,
      commitSha: null,
      verifyCommand: null,
      verifyOutput: null,
      reviewVerdict: null,
      reviewSummary: null,
      reworkCount: 0,
      maxReworks: 1,
      roleConfig: null,
      summary: null,
      errorMessage: null,
      contextSummary: null,
      knowledgeIds: [],
      requirePlanApproval: true,
      maxConcurrency: 2,
      hasPatch: false,
      patchTruncated: false,
      plan: null,
      createdAt: '2026-12-02T10:00:00.000Z',
      updatedAt: '2026-12-02T12:00:00.000Z',
      finishedAt: null,
    },
  ];

  const chats: WorkspaceChat[] = [
    {
      id: 'chat_1',
      projectId: 'p2',
      name: 'Antigravity 아키텍처 점검',
      tool: 'Antigravity',
      model: 'gemini-4-neon-medium',
      cliSessionId: '92189c54-1a25-4c82-8054-a676643f52d4',
      resumeMode: 'cli_native',
      latestStatus: 'completed',
      createdAt: '2026-12-02T09:00:00.000Z',
      updatedAt: '2026-12-02T11:00:00.000Z',
    },
  ];

  it('groups sessions by project, prioritizes active projects, and filters cleanly', () => {
    const groups = buildProjectSessionGroups(projects, runs, chats, '');
    expect(groups.map((g) => g.project.id)).toEqual(['p1', 'p2']);
    expect(groups[0]?.activeCount).toBe(1);
    expect(groups[0]?.sessions[0]?.key).toBe('orch:orch_1');
    expect(groups[1]?.sessions[0]?.key).toBe('chat:chat_1');

    const filtered = buildProjectSessionGroups(projects, runs, chats, '아키텍처');
    expect(filtered.map((g) => g.project.id)).toEqual(['p2']);
    expect(filtered[0]?.sessions.length).toBe(1);
  });

  it('parses station session keys, titles, and unified diff summaries', () => {
    expect(parseStationSessionKey('orch:orch_1:task_9')).toEqual({ kind: 'orchestration', id: 'orch_1' });
    expect(parseStationSessionKey('chat:chat_1')).toEqual({ kind: 'chat', id: 'chat_1' });
    expect(deriveTitleFromPrompt('\n  첫 줄 제목입니다  \n둘째 줄')).toBe('첫 줄 제목입니다');

    const diff = parseDiffSummary(
      [
        'diff --git a/src/a.ts b/src/a.ts',
        '--- a/src/a.ts',
        '+++ b/src/a.ts',
        '@@ -1,2 +1,3 @@',
        ' const x = 1;',
        '-const y = 2;',
        '+const y = 3;',
        '+const z = 4;',
      ].join('\n'),
    );
    expect(diff.files.length).toBe(1);
    expect(diff.files[0]?.path).toBe('src/a.ts');
    expect(diff.totalAdded).toBe(2);
    expect(diff.totalRemoved).toBe(1);
  });
});
