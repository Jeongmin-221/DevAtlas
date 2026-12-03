import { realpathSync } from 'node:fs';
import type { CoreContext } from '@devatlas/core';
import {
  CreateAiSessionInputSchema,
  RenameAiSessionInputSchema,
  ResolveAiApprovalInputSchema,
  SendAiMessageInputSchema,
  SUPPORTED_ORCHESTRATION_MODELS,
  type OrchestrationTool,
} from '@devatlas/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireRegisteredDevice, requireScope } from '../auth-middleware.js';
import { SessionEngine } from '../session-engine.js';
import type { WorkspaceRunner } from '../workspace-runner.js';

type ProjectParams = { projectId: string };
type SessionParams = ProjectParams & { sessionId: string };

export function registerAiSessionRoutes(
  app: FastifyInstance,
  core: CoreContext,
  runner: WorkspaceRunner | null,
): void {
  const engine = runner ? new SessionEngine(core, runner) : null;
  const deviceOnly = requireRegisteredDevice(core);

  const registeredRunnerOnly = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    if (!runner || !engine) {
      reply.code(503).send({ error: '홈서버에서 AI 작업공간 실행이 활성화되어 있지 않습니다.' });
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

  const root = '/api/v1/projects/:projectId/ai-sessions';
  const read = { preHandler: [requireScope(core, 'read')] };
  const writeDevice = { preHandler: [requireScope(core, 'write'), deviceOnly] };
  const writeRun = { preHandler: [requireScope(core, 'write'), registeredRunnerOnly] };

  // 프로젝트별 대화 세션 목록
  app.get<{ Params: ProjectParams }>(root, read, async (req, reply) => {
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    const tools = availableTools();
    return {
      sessions: core.aiSessions.listSessions(project.id),
      tools,
      supportedModels: SUPPORTED_ORCHESTRATION_MODELS,
      settings: core.orchestration.getSettings(),
      canRun: Boolean(runner && allowedRoot(project.rootPath) && tools.length > 0),
    };
  });

  // 새 대화 세션 생성
  app.post<{ Params: ProjectParams }>(root, writeDevice, async (req, reply) => {
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    const parsed = CreateAiSessionInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: '세션 생성 옵션을 확인해 주세요.', details: parsed.error.flatten() });
    }
    const session = core.aiSessions.createSession(project.id, parsed.data);
    return reply.code(201).send({ session });
  });

  // 대화 세션 상세 (Session + Messages + Runs + Tasks + Approvals + Events + 실시간 스트리밍 초안)
  app.get<{ Params: SessionParams }>(`${root}/:sessionId`, read, async (req, reply) => {
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    const detail = core.aiSessions.getSessionDetail(project.id, req.params.sessionId);
    if (!detail) return reply.code(404).send({ error: '대화 세션을 찾을 수 없습니다.' });

    if (engine) {
      for (const run of detail.runs) {
        const draft = engine.getLiveDraft(run.id);
        if (draft) {
          run.streamingText = draft;
          if (run.assistantMessageId) {
            const msg = detail.messages.find((m) => m.id === run.assistantMessageId);
            if (msg) msg.content = draft;
          }
        }
      }
    }
    return detail;
  });

  // 세션 이름 변경
  app.patch<{ Params: SessionParams }>(`${root}/:sessionId`, writeDevice, async (req, reply) => {
    const parsed = RenameAiSessionInputSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: '세션 이름을 확인해 주세요.' });
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    const session = core.aiSessions.renameSession(project.id, req.params.sessionId, parsed.data.title);
    if (!session) return reply.code(404).send({ error: '대화 세션을 찾을 수 없습니다.' });
    return { session };
  });

  // 세션 삭제 (실행 중이면 차단, 승인 대기는 삭제 가능)
  app.delete<{ Params: SessionParams }>(`${root}/:sessionId`, writeDevice, async (req, reply) => {
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    if (engine?.isSessionExecuting(req.params.sessionId)) {
      return reply.code(409).send({ error: '실행 중인 세션은 중단한 뒤 삭제할 수 있습니다.' });
    }
    const res = core.aiSessions.deleteSession(project.id, req.params.sessionId);
    if (!res.deleted) {
      if (res.reason === 'active') {
        return reply.code(409).send({ error: '실행 중이거나 대기 중인 작업이 있어 삭제할 수 없습니다.' });
      }
      return reply.code(404).send({ error: '대화 세션을 찾을 수 없습니다.' });
    }
    return { deleted: true };
  });

  // 메시지 전송 (승인 대기 중이어도 항상 허용, 실행 중이면 안전하게 대기열에 적재)
  app.post<{ Params: SessionParams }>(`${root}/:sessionId/messages`, writeRun, async (req, reply) => {
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    const rootPath = allowedRoot(project.rootPath);
    if (!rootPath || !engine) {
      return reply.code(403).send({ error: '홈서버에서 실행을 허용한 프로젝트가 아닙니다.' });
    }
    const parsed = SendAiMessageInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: '메시지 내용을 확인해 주세요.', details: parsed.error.flatten() });
    }
    try {
      const result = engine.enqueueMessage(project.id, req.params.sessionId, rootPath, parsed.data);
      return reply.code(202).send(result);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '메시지를 처리하지 못했습니다.';
      const code = msg.includes('찾을 수 없습니다') ? 404 : msg.includes('연결되어 있지 않') || msg.includes('사용할 수 없습니다') ? 503 : 400;
      return reply.code(code).send({ error: msg });
    }
  });

  // 실행 중인 작업 및 대기열 중단
  app.post<{ Params: SessionParams }>(`${root}/:sessionId/cancel`, writeRun, async (req, reply) => {
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    const session = core.aiSessions.getSession(project.id, req.params.sessionId);
    if (!session) return reply.code(404).send({ error: '대화 세션을 찾을 수 없습니다.' });
    const result = engine!.cancelSession(session.id);
    return result;
  });

  // 미커밋 변경사항 커밋 승인 카드 요청 (UI 버튼용)
  app.post<{ Params: SessionParams }>(`${root}/:sessionId/request-commit`, writeRun, async (req, reply) => {
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    try {
      const result = engine!.requestCommitApproval(project.id, req.params.sessionId);
      return reply.code(201).send(result);
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : '커밋 승인 요청을 생성하지 못했습니다.',
      });
    }
  });

  // 승인 요청 처리 (계획 승인 또는 로컬 브랜치 커밋 승인 / 거절)
  app.post<{ Params: SessionParams & { approvalId: string } }>(
    `${root}/:sessionId/approvals/:approvalId`,
    writeRun,
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
      const rootPath = allowedRoot(project.rootPath);
      if (!rootPath || !engine) {
        return reply.code(403).send({ error: '홈서버에서 실행을 허용한 프로젝트가 아닙니다.' });
      }
      const parsed = ResolveAiApprovalInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: '승인 요청 형식을 확인해 주세요.' });
      }
      try {
        const result = await engine.resolveApproval(
          project.id,
          req.params.sessionId,
          req.params.approvalId,
          rootPath,
          parsed.data.decision,
          parsed.data.note,
          parsed.data.commitMessage,
        );
        return result;
      } catch (error) {
        const msg = error instanceof Error ? error.message : '승인 처리에 실패했습니다.';
        const code = msg.includes('찾을 수 없습니다') ? 404 : msg.includes('이미 처리') || msg.includes('실행 중') ? 409 : 400;
        return reply.code(code).send({ error: msg });
      }
    },
  );

  // 세션의 현재 미커밋 누적 패치 조회
  app.get<{ Params: SessionParams }>(`${root}/:sessionId/working-patch`, read, async (req, reply) => {
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    const data = core.aiSessions.getSessionWorkingState(project.id, req.params.sessionId);
    if (!data) return reply.code(404).send({ error: '대화 세션을 찾을 수 없습니다.' });
    return data;
  });

  // 특정 실행(Run) 패치 조회
  app.get<{ Params: SessionParams & { runId: string } }>(`${root}/:sessionId/runs/:runId/patch`, read, async (req, reply) => {
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    const data = core.aiSessions.getRunPatch(project.id, req.params.sessionId, req.params.runId);
    if (!data) return reply.code(404).send({ error: '실행 기록을 찾을 수 없습니다.' });
    return data;
  });

  // 특정 작업(Task) 패치 조회
  app.get<{ Params: SessionParams & { runId: string; taskId: string } }>(
    `${root}/:sessionId/runs/:runId/tasks/:taskId/patch`,
    read,
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
      const data = core.aiSessions.getTaskPatch(project.id, req.params.sessionId, req.params.runId, req.params.taskId);
      if (!data) return reply.code(404).send({ error: '하위 작업을 찾을 수 없습니다.' });
      return data;
    },
  );
}
