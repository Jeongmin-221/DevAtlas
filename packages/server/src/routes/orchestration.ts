import { realpathSync } from 'node:fs';
import type { CoreContext } from '@devatlas/core';
import {
  CreateOrchestrationRunInputSchema,
  OrchestrationSettingsSchema,
  SUPPORTED_ORCHESTRATION_MODELS,
  type OrchestrationTool,
} from '@devatlas/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireRegisteredDevice, requireScope } from '../auth-middleware.js';
import { OrchestrationEngine } from '../orchestration-engine.js';
import type { WorkspaceRunner } from '../workspace-runner.js';

const reworkBodySchema = z.object({ feedback: z.string().trim().max(2000).optional() }).optional();
const renameRunSchema = z.object({ title: z.string().trim().min(1).max(200) });

export function registerOrchestrationRoutes(
  app: FastifyInstance,
  core: CoreContext,
  runner: WorkspaceRunner | null,
): void {
  const engine = runner ? new OrchestrationEngine(core, runner) : null;
  const deviceOnly = requireRegisteredDevice(core);

  const registeredRunnerOnly = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    if (!runner) {
      reply.code(503).send({ error: '홈서버에서 작업공간 실행(오케스트레이션)을 활성화해야 합니다.' });
      return;
    }
    await deviceOnly(req, reply);
  };

  const allowedRoot = (rootPath: string): string | null => {
    try {
      const resolved = realpathSync(rootPath);
      return runner?.roots.has(resolved) ? resolved : null;
    } catch {
      return null;
    }
  };

  const availableTools = (): OrchestrationTool[] =>
    runner ? ([...(runner.tools ?? ['Codex'])] as OrchestrationTool[]) : [];

  // 역할·모델 배정 설정 조회
  app.get('/api/v1/orchestration/settings', { preHandler: requireScope(core, 'read') }, async () => ({
    settings: core.orchestration.getSettings(),
    supportedModels: SUPPORTED_ORCHESTRATION_MODELS,
    tools: availableTools(),
  }));

  // 역할·모델 배정 설정 저장 (등록된 기기 전용)
  app.put('/api/v1/orchestration/settings', { preHandler: [requireScope(core, 'write'), deviceOnly] }, async (req, reply) => {
    const parsed = OrchestrationSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: '역할·모델 설정 형식을 확인해 주세요.', details: parsed.error.flatten() });
    }
    try {
      const settings = core.orchestration.updateSettings(parsed.data);
      return { settings, supportedModels: SUPPORTED_ORCHESTRATION_MODELS, tools: availableTools() };
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : '지원되지 않는 모델 설정입니다.',
      });
    }
  });

  // 전역 활성 오케스트레이션 + 대화 세션 개발 작업 + 최근 종료 결과 조회 (3D 오피스/월드맵 선박 실시간 동기화용)
  app.get('/api/v1/orchestrations/active', { preHandler: requireScope(core, 'read') }, async () => ({
    runs: core.orchestration.listActiveRuns(),
    recentFinished: core.orchestration.listRecentlyFinishedRuns(180),
    sessionRuns: core.aiSessions.listActiveRobotRuns(),
    recentFinishedSessionRuns: core.aiSessions.listRecentlyFinishedRobotRuns(180),
  }));

  // 프로젝트별 오케스트레이션 목록 + 실행 가능 상태
  app.get<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/orchestrations',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
      const tools = availableTools();
      const canRun = Boolean(runner && allowedRoot(project.rootPath) && tools.length > 0);
      return {
        runs: core.orchestration.listRuns(project.id),
        tools,
        canRun,
        settings: core.orchestration.getSettings(),
      };
    },
  );

  // 오케스트레이션 상세 (Run + Tasks + Events)
  app.get<{ Params: { projectId: string; runId: string } }>(
    '/api/v1/projects/:projectId/orchestrations/:runId',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
      const detail = core.orchestration.getRunDetail(project.id, req.params.runId);
      if (!detail) return reply.code(404).send({ error: '오케스트레이션 실행을 찾을 수 없습니다.' });
      return detail;
    },
  );

  // 통합 패치(Diff) 조회
  app.get<{ Params: { projectId: string; runId: string } }>(
    '/api/v1/projects/:projectId/orchestrations/:runId/patch',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
      const data = core.orchestration.getRunPatch(project.id, req.params.runId);
      if (!data) return reply.code(404).send({ error: '오케스트레이션 실행을 찾을 수 없습니다.' });
      return data;
    },
  );

  // 개별 워커 패치 조회
  app.get<{ Params: { projectId: string; runId: string; taskId: string } }>(
    '/api/v1/projects/:projectId/orchestrations/:runId/tasks/:taskId/patch',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
      const data = core.orchestration.getTaskPatch(project.id, req.params.runId, req.params.taskId);
      if (!data) return reply.code(404).send({ error: '워커 작업을 찾을 수 없습니다.' });
      return data;
    },
  );

  // 오케스트레이션 시작 (1단계: Planner 읽기 전용 계획 수립 → 반드시 사용자 승인 대기)
  app.post<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/orchestrations',
    { preHandler: [requireScope(core, 'write'), registeredRunnerOnly] },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });

      const rootPath = allowedRoot(project.rootPath);
      if (!rootPath || !engine) {
        return reply.code(403).send({ error: '홈서버에서 실행을 허용한 프로젝트가 아닙니다.' });
      }

      const parsed = CreateOrchestrationRunInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: '목표와 옵션을 확인해 주세요.', details: parsed.error.flatten() });
      }

      const settings = core.orchestration.getSettings();
      // 지정된 핵심 역할(Planner, Main Worker, Reviewer)의 도구·모델이 실제로 준비됐는지 엄격 검증 (임의 대체 금지)
      try {
        engine.assertRoleReady(settings.roles.planner, 'Planner');
        engine.assertRoleReady(settings.roles.mainWorker, 'Main Worker');
        engine.assertRoleReady(settings.roles.reviewer, 'Reviewer');
      } catch (error) {
        return reply.code(503).send({
          error: error instanceof Error ? error.message : '역할에 지정된 CLI/모델을 사용할 수 없습니다.',
        });
      }

      const active = core.orchestration
        .listRuns(project.id, 10)
        .find((r) =>
          ['queued', 'planning', 'awaiting_approval', 'running', 'integrating', 'verifying', 'reviewing', 'awaiting_final_approval'].includes(
            r.status,
          ),
        );
      if (active || engine.isProjectLocked(project.id)) {
        return reply.code(409).send({
          error: '이 프로젝트에서 이미 진행 중이거나 승인 대기 중인 오케스트레이션이 있습니다. 완료 또는 중단 후 새 작업을 시작해 주세요.',
        });
      }
      const runningSingleChat = core.database.db
        .prepare("SELECT 1 FROM jobs WHERE project_id = ? AND type = 'workspace.codex' AND status IN ('queued', 'running') LIMIT 1")
        .get(project.id);
      if (runningSingleChat) {
        return reply.code(409).send({
          error: '이 프로젝트에서 실행 중인 단일 AI 대화가 있습니다. 완료 또는 중단 후 오케스트레이션을 시작해 주세요.',
        });
      }

      const run = core.orchestration.createRun(
        project.id,
        { ...parsed.data, requirePlanApproval: true },
        settings,
      );
      engine.startPlanning(run.id, rootPath);
      return reply.code(202).send({ run });
    },
  );

  // 2단계: 사용자 계획 승인 → 워커 실행 · 테스트 검증 · Reviewer 검토 → 최종 승인 대기
  app.post<{ Params: { projectId: string; runId: string } }>(
    '/api/v1/projects/:projectId/orchestrations/:runId/approve',
    { preHandler: [requireScope(core, 'write'), registeredRunnerOnly] },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
      const rootPath = allowedRoot(project.rootPath);
      if (!rootPath || !engine) {
        return reply.code(403).send({ error: '홈서버에서 실행을 허용한 프로젝트가 아닙니다.' });
      }
      const detail = core.orchestration.getRunDetail(project.id, req.params.runId);
      if (!detail) return reply.code(404).send({ error: '오케스트레이션 실행을 찾을 수 없습니다.' });
      if (detail.run.status !== 'awaiting_approval') {
        return reply.code(409).send({ error: '계획 승인 대기 상태인 오케스트레이션만 승인할 수 있습니다.' });
      }

      engine.approveAndExecute(detail.run.id, rootPath);
      return reply.code(202).send({ run: core.orchestration.getRunById(detail.run.id) });
    },
  );

  // 7단계: 사용자 최종 승인 → 로컬 브랜치(devatlas/orch-*)에 커밋 (원격 Push 금지)
  app.post<{ Params: { projectId: string; runId: string } }>(
    '/api/v1/projects/:projectId/orchestrations/:runId/commit',
    { preHandler: [requireScope(core, 'write'), registeredRunnerOnly] },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
      const rootPath = allowedRoot(project.rootPath);
      if (!rootPath || !engine) {
        return reply.code(403).send({ error: '홈서버에서 실행을 허용한 프로젝트가 아닙니다.' });
      }
      const detail = core.orchestration.getRunDetail(project.id, req.params.runId);
      if (!detail) return reply.code(404).send({ error: '오케스트레이션 실행을 찾을 수 없습니다.' });
      if (detail.run.status !== 'awaiting_final_approval') {
        return reply.code(409).send({ error: '최종 승인 대기 상태인 오케스트레이션만 커밋 승인할 수 있습니다.' });
      }
      try {
        const committed = await engine.commitApprovedRun(detail.run.id, rootPath);
        return { run: committed };
      } catch (error) {
        return reply.code(500).send({
          error: error instanceof Error ? error.message : '로컬 브랜치 커밋에 실패했습니다.',
        });
      }
    },
  );

  // 제한된 횟수 내 재작업 요청 (최대 maxReworks회)
  app.post<{ Params: { projectId: string; runId: string } }>(
    '/api/v1/projects/:projectId/orchestrations/:runId/rework',
    { preHandler: [requireScope(core, 'write'), registeredRunnerOnly] },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
      const rootPath = allowedRoot(project.rootPath);
      if (!rootPath || !engine) {
        return reply.code(403).send({ error: '홈서버에서 실행을 허용한 프로젝트가 아닙니다.' });
      }
      const detail = core.orchestration.getRunDetail(project.id, req.params.runId);
      if (!detail) return reply.code(404).send({ error: '오케스트레이션 실행을 찾을 수 없습니다.' });
      const parsedBody = reworkBodySchema.safeParse(req.body);
      try {
        const updated = engine.requestRework(
          detail.run.id,
          rootPath,
          parsedBody.success ? parsedBody.data?.feedback : undefined,
        );
        return reply.code(202).send({ run: updated });
      } catch (error) {
        return reply.code(409).send({
          error: error instanceof Error ? error.message : '재작업을 시작할 수 없습니다.',
        });
      }
    },
  );

  // 오케스트레이션 중단 (실행 중 CLI 프로세스 즉시 종료)
  app.post<{ Params: { projectId: string; runId: string } }>(
    '/api/v1/projects/:projectId/orchestrations/:runId/cancel',
    { preHandler: [requireScope(core, 'write'), registeredRunnerOnly] },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
      const detail = core.orchestration.getRunDetail(project.id, req.params.runId);
      if (!detail) return reply.code(404).send({ error: '오케스트레이션 실행을 찾을 수 없습니다.' });
      if (!engine) return reply.code(503).send({ error: '오케스트레이션 엔진이 비활성화되어 있습니다.' });

      const cancelled = engine.cancelRun(detail.run.id);
      if (!cancelled) {
        return reply.code(409).send({ error: '이미 종료된 오케스트레이션입니다.' });
      }
      return { run: core.orchestration.getRunById(detail.run.id) };
    },
  );

  // 오케스트레이션 세션 이름 변경 (등록된 기기 전용)
  app.patch<{ Params: { projectId: string; runId: string } }>(
    '/api/v1/projects/:projectId/orchestrations/:runId',
    { preHandler: [requireScope(core, 'write'), deviceOnly] },
    async (req, reply) => {
      const parsed = renameRunSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: '세션 이름을 확인해 주세요.' });
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
      const run = core.orchestration.renameRun(project.id, req.params.runId, parsed.data.title);
      if (!run) return reply.code(404).send({ error: '오케스트레이션 실행을 찾을 수 없습니다.' });
      return { run };
    },
  );

  // 오케스트레이션 세션 삭제 (실행 중이면 차단)
  app.delete<{ Params: { projectId: string; runId: string } }>(
    '/api/v1/projects/:projectId/orchestrations/:runId',
    { preHandler: [requireScope(core, 'write'), deviceOnly] },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
      if (engine?.isRunning(req.params.runId)) {
        return reply.code(409).send({ error: '실행 중인 세션은 중단한 뒤 삭제할 수 있습니다.' });
      }
      const res = core.orchestration.deleteRun(project.id, req.params.runId);
      if (!res.deleted) {
        if (res.reason === 'active') {
          return reply.code(409).send({ error: '실행 중인 세션은 중단한 뒤 삭제할 수 있습니다.' });
        }
        return reply.code(404).send({ error: '오케스트레이션 실행을 찾을 수 없습니다.' });
      }
      return { deleted: true };
    },
  );

  // 결과 보고서 3F 도서관 저장 (등록된 기기 전용)
  app.post<{ Params: { projectId: string; runId: string } }>(
    '/api/v1/projects/:projectId/orchestrations/:runId/save-report',
    { preHandler: [requireScope(core, 'write'), deviceOnly] },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
      const item = core.orchestration.saveRunReportToLibrary(project.id, req.params.runId);
      if (!item) return reply.code(404).send({ error: '오케스트레이션 실행을 찾을 수 없습니다.' });
      return reply.code(201).send({ item });
    },
  );
}
