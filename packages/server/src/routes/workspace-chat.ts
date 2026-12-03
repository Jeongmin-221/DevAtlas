import { randomUUID } from 'node:crypto';
import type { CoreContext } from '@devatlas/core';
import { SUPPORTED_ORCHESTRATION_MODELS, type Job, type WorkspaceChat } from '@devatlas/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireScope } from '../auth-middleware.js';
import {
  assertSupportedModel,
  RunCancelledError,
  WORKSPACE_JOB_TYPE,
  type WorkspaceResult,
  type WorkspaceRunner,
  type WorkspaceTool,
} from '../workspace-runner.js';

type ProjectParams = { projectId: string };
type ChatParams = ProjectParams & { id: string };

const toolSchema = z.enum(['Codex', 'Claude Code', 'Antigravity']);
const createSchema = z.object({
  name: z.string().trim().min(1).max(200),
  tool: toolSchema,
  model: z.string().trim().min(1).max(120).optional(),
});
const renameSchema = z.object({
  name: z.string().trim().min(1).max(200),
});
const messageSchema = z.object({
  message: z.string().trim().min(1).max(8000),
  requestId: z.string().uuid(),
  model: z.string().trim().min(1).max(120).optional(),
});

const historyFilter = `project_id = ? AND type = '${WORKSPACE_JOB_TYPE}'
  AND json_valid(payload_json) AND json_extract(payload_json, '$.chatId') = ?`;

interface ChatRow {
  id: string;
  project_id: string;
  name: string;
  root_path: string;
  tool: WorkspaceTool;
  model: string | null;
  cli_session_id: string | null;
  created_at: string;
  updated_at: string | null;
  latest_status?: WorkspaceChat['latestStatus'] | null;
}

function workerTypeForTool(tool: WorkspaceTool): string {
  if (tool === 'Codex') return 'codex';
  if (tool === 'Antigravity') return 'antigravity';
  return 'claude-code';
}

function mapChatRow(row: ChatRow): WorkspaceChat {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    tool: row.tool,
    model: row.model ?? null,
    cliSessionId: row.cli_session_id ?? null,
    resumeMode: row.tool === 'Antigravity' ? 'cli_native' : 'history_replay',
    latestStatus: row.latest_status ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

export function makeChatHandler(
  core: CoreContext,
  runner: WorkspaceRunner,
  drafts: Map<string, string>,
  abortControllers: Map<string, AbortController>,
) {
  return async (job: Job, root: string): Promise<Record<string, unknown>> => {
    const { chatId, message, tool, model } = job.payload;
    const parsedTool = toolSchema.safeParse(tool);
    if (typeof chatId !== 'string' || typeof message !== 'string' || !parsedTool.success) {
      throw new Error('대화 메시지를 읽지 못했습니다.');
    }
    const db = core.database.db;
    const chatRow = db
      .prepare('SELECT id, model, cli_session_id FROM workspace_conversations WHERE id = ? AND project_id = ?')
      .get(chatId, job.projectId) as { id: string; model: string | null; cli_session_id: string | null } | undefined;

    const effectiveModel =
      typeof model === 'string' && model.trim()
        ? assertSupportedModel(parsedTool.data, model.trim())
        : assertSupportedModel(parsedTool.data, chatRow?.model ?? undefined);

    const filters = [job.projectId, chatId];
    const older = 'AND rowid < (SELECT rowid FROM jobs WHERE id = ?)';
    const last = db
      .prepare(
        `SELECT result_json FROM jobs WHERE ${historyFilter} ${older}
         AND status = 'completed' ORDER BY rowid DESC LIMIT 1`,
      )
      .get(...filters, job.id) as { result_json: string } | undefined;
    const previous = last ? (JSON.parse(last.result_json) as WorkspaceResult) : undefined;

    const useNativeResume = parsedTool.data === 'Antigravity' && Boolean(chatRow?.cli_session_id);
    let prompt = message;
    if (!useNativeResume) {
      const history = db
        .prepare(
          `SELECT json_extract(payload_json, '$.message') AS message,
           substr(json_extract(result_json, '$.summary'), 1, 2000) AS answer
           FROM jobs WHERE ${historyFilter} ${older} AND status = 'completed' ORDER BY rowid DESC LIMIT 8`,
        )
        .all(...filters, job.id) as Array<{ message: string; answer: string }>;
      if (history.length) {
        prompt = `Continue this DevAtlas conversation in the current checkout. Previous turns are context. Act on the current user message.\n\nConversation history (chronological):\n${JSON.stringify(
          history.reverse().map(({ message: msg, answer }) => ({ message: msg.slice(0, 2000), answer })),
        )}\n\nCurrent user message:\n${message}`;
      }
    }

    const controller = new AbortController();
    abortControllers.set(job.id, controller);
    try {
      const result = await runner.run(root, prompt, {
        tool: parsedTool.data,
        model: effectiveModel,
        previous,
        resumeSessionId: useNativeResume ? chatRow?.cli_session_id ?? null : null,
        signal: controller.signal,
        onUpdate: (text) => drafts.set(job.id, text.slice(0, 32000)),
      });
      const now = new Date().toISOString();
      if (parsedTool.data === 'Antigravity' && result.cliSessionId) {
        db.prepare('UPDATE workspace_conversations SET cli_session_id = ?, updated_at = ? WHERE id = ? AND project_id = ?').run(
          result.cliSessionId,
          now,
          chatId,
          job.projectId,
        );
      } else {
        db.prepare('UPDATE workspace_conversations SET updated_at = ? WHERE id = ? AND project_id = ?').run(now, chatId, job.projectId);
      }
      return { ...result };
    } catch (error) {
      if (error instanceof RunCancelledError) {
        throw error;
      }
      throw error;
    } finally {
      abortControllers.delete(job.id);
      drafts.delete(job.id);
    }
  };
}

export function registerWorkspaceChatRoutes(
  app: FastifyInstance,
  core: CoreContext,
  runner: WorkspaceRunner | null,
  ownerOnly: (req: FastifyRequest, reply: FastifyReply) => Promise<void>,
  allowedRoot: (root: string) => string | null,
  drafts: Map<string, string>,
  abortControllers: Map<string, AbortController>,
): void {
  const root = '/api/v1/projects/:projectId/workspace-chats';
  const read = { preHandler: [requireScope(core, 'read')] };
  const write = { preHandler: [requireScope(core, 'write'), ownerOnly] };
  const db = core.database.db;
  const tools: readonly WorkspaceTool[] = runner ? runner.tools ?? ['Codex'] : [];

  const chatSelectSql = `SELECT c.id, c.project_id, c.name, c.root_path, c.tool, c.model, c.cli_session_id, c.created_at,
      COALESCE(
        (SELECT max(updated_at) FROM jobs j WHERE j.project_id = c.project_id AND
          j.type = '${WORKSPACE_JOB_TYPE}' AND json_valid(j.payload_json) AND json_extract(j.payload_json, '$.chatId') = c.id),
        c.updated_at,
        c.created_at
      ) AS updated_at,
      (SELECT j.status FROM jobs j WHERE j.project_id = c.project_id AND
        j.type = '${WORKSPACE_JOB_TYPE}' AND json_valid(j.payload_json) AND json_extract(j.payload_json, '$.chatId') = c.id
        ORDER BY j.rowid DESC LIMIT 1) AS latest_status
    FROM workspace_conversations c`;

  const resolve = ({ projectId, id }: ChatParams) => {
    const project = core.projects.resolveProject(projectId);
    if (!project) return null;
    const chat = db
      .prepare(`${chatSelectSql} WHERE c.id = ? AND c.project_id = ?`)
      .get(id, project.id) as ChatRow | undefined;
    return chat ? { project, chat } : null;
  };

  // 전체 프로젝트의 작업공간 세션(오케스트레이션 + 단일 AI 대화) 통합 조회
  app.get('/api/v1/workspace/sessions', read, async () => {
    const allProjects = core.projects.list().filter((p) => p.config?.hideFromSolarSystem !== true);
    const projectSummaries = allProjects.map((p) => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      canRun: Boolean(runner && allowedRoot(p.rootPath) && tools.length > 0),
    }));
    const chatRows = db
      .prepare(`${chatSelectSql} ORDER BY updated_at DESC, c.id ASC LIMIT 160`)
      .all() as unknown as ChatRow[];
    const runs = core.orchestration.listAllRuns(160);
    const sessions = core.aiSessions.listSessions(undefined, 160);
    return {
      projects: projectSummaries,
      sessions,
      runs,
      chats: chatRows.map(mapChatRow),
      tools,
      supportedModels: SUPPORTED_ORCHESTRATION_MODELS,
      settings: core.orchestration.getSettings(),
    };
  });

  app.get<{ Params: ProjectParams }>(root, read, async (req, reply) => {
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    const rows = db
      .prepare(`${chatSelectSql} WHERE c.project_id = ? ORDER BY updated_at DESC, c.id ASC`)
      .all(project.id) as unknown as ChatRow[];
    return {
      chats: rows.map(mapChatRow),
      tools,
      supportedModels: SUPPORTED_ORCHESTRATION_MODELS,
      canRun: Boolean(allowedRoot(project.rootPath)),
    };
  });

  app.post<{ Params: ProjectParams }>(root, write, async (req, reply) => {
    const input = createSchema.safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: '제목과 실행 도구를 확인해 주세요.' });
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    const rootPath = allowedRoot(project.rootPath);
    if (!rootPath) return reply.code(403).send({ error: '실행을 허용한 프로젝트가 아닙니다.' });
    if (!tools.includes(input.data.tool)) return reply.code(503).send({ error: '선택한 도구를 사용할 수 없습니다.' });

    let validatedModel: string | null = null;
    try {
      const requested = input.data.model ?? SUPPORTED_ORCHESTRATION_MODELS[input.data.tool]?.[0]?.id;
      validatedModel = assertSupportedModel(input.data.tool, requested) ?? null;
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : '지원되지 않는 모델입니다.',
      });
    }

    const now = new Date().toISOString();
    const id = randomUUID();
    db.prepare(
      'INSERT INTO workspace_conversations (id, project_id, name, root_path, tool, model, cli_session_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)',
    ).run(id, project.id, input.data.name, rootPath, input.data.tool, validatedModel, now, now);

    const chat: WorkspaceChat = {
      id,
      projectId: project.id,
      name: input.data.name,
      tool: input.data.tool,
      model: validatedModel,
      cliSessionId: null,
      resumeMode: input.data.tool === 'Antigravity' ? 'cli_native' : 'history_replay',
      latestStatus: null,
      createdAt: now,
      updatedAt: now,
    };
    return reply.code(201).send({ chat });
  });

  app.patch<{ Params: ChatParams }>(root + '/:id', write, async (req, reply) => {
    const input = renameSchema.safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: '세션 이름을 확인해 주세요.' });
    const target = resolve(req.params);
    if (!target) return reply.code(404).send({ error: '대화를 찾을 수 없습니다.' });
    const now = new Date().toISOString();
    db.prepare('UPDATE workspace_conversations SET name = ?, updated_at = ? WHERE id = ? AND project_id = ?').run(
      input.data.name,
      now,
      target.chat.id,
      target.project.id,
    );
    const updated = resolve(req.params);
    return { chat: mapChatRow(updated!.chat) };
  });

  app.delete<{ Params: ChatParams }>(root + '/:id', write, async (req, reply) => {
    const result = core.database.transaction(() => {
      const target = resolve(req.params);
      if (!target) return { code: 404 as const, error: '대화를 찾을 수 없습니다.' };
      const running = db
        .prepare(`SELECT 1 FROM jobs WHERE ${historyFilter} AND status IN ('queued', 'running') LIMIT 1`)
        .get(target.project.id, target.chat.id);
      if (running) {
        return { code: 409 as const, error: '실행 중인 세션은 중단한 뒤 삭제할 수 있습니다.' };
      }
      db.prepare(`DELETE FROM jobs WHERE ${historyFilter}`).run(target.project.id, target.chat.id);
      db.prepare('DELETE FROM workspace_conversations WHERE id = ? AND project_id = ?').run(
        target.chat.id,
        target.project.id,
      );
      return { code: 200 as const, deleted: true };
    });
    return reply.code(result.code).send('error' in result ? { error: result.error } : { deleted: result.deleted });
  });

  app.post<{ Params: ChatParams }>(root + '/:id/cancel', write, async (req, reply) => {
    const target = resolve(req.params);
    if (!target) return reply.code(404).send({ error: '대화를 찾을 수 없습니다.' });
    const activeJobs = db
      .prepare(`SELECT id FROM jobs WHERE ${historyFilter} AND status IN ('queued', 'running')`)
      .all(target.project.id, target.chat.id) as Array<{ id: string }>;
    if (!activeJobs.length) {
      return { cancelled: false };
    }
    const now = new Date().toISOString();
    for (const jobRow of activeJobs) {
      const ctrl = abortControllers.get(jobRow.id);
      if (ctrl && !ctrl.signal.aborted) {
        ctrl.abort();
      }
      db.prepare(
        `UPDATE jobs SET status = 'interrupted', error_message = ?, updated_at = ? WHERE id = ? AND status IN ('queued', 'running')`,
      ).run('사용자가 작업을 중단했습니다.', now, jobRow.id);
    }
    return { cancelled: true };
  });

  app.get<{ Params: ChatParams }>(root + '/:id/turns', read, async (req, reply) => {
    const target = resolve(req.params);
    if (!target) return reply.code(404).send({ error: '대화를 찾을 수 없습니다.' });
    const turns = db
      .prepare(
        `SELECT id, status, created_at AS createdAt, error_message AS error,
         json_extract(payload_json, '$.message') AS message,
         json_extract(payload_json, '$.model') AS model,
         substr(json_extract(result_json, '$.summary'), 1, 32000) AS answer,
         length(json_extract(result_json, '$.patch')) > 0 AS hasPatch,
         json_extract(result_json, '$.patchTruncated') AS patchTruncated
         FROM jobs WHERE ${historyFilter} ORDER BY rowid DESC LIMIT 50`,
      )
      .all(target.project.id, target.chat.id) as Array<Record<string, unknown>>;
    return {
      chat: mapChatRow(target.chat),
      turns: turns.reverse().map((row) => ({
        ...row,
        answer: drafts.get(String(row.id)) ?? row.answer,
        hasPatch: Boolean(row.hasPatch),
        patchTruncated: Boolean(row.patchTruncated),
      })),
    };
  });

  app.post<{ Params: ChatParams }>(root + '/:id/turns', write, async (req, reply) => {
    const input = messageSchema.safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: '메시지를 확인해 주세요.' });
    const result = core.database.transaction(() => {
      const target = resolve(req.params);
      if (!target) return { code: 404 as const, error: '대화를 찾을 수 없습니다.' };
      const { project, chat } = target;
      const { tool } = chat;
      const existing = db
        .prepare(`SELECT id FROM jobs WHERE ${historyFilter} AND json_extract(payload_json, '$.requestId') = ?`)
        .get(project.id, chat.id, input.data.requestId) as { id: string } | undefined;
      if (existing) return { code: 202 as const, id: existing.id };
      if (!tools.includes(tool)) return { code: 503 as const, error: '이 도구를 사용할 수 없습니다.' };

      let validatedModel: string | undefined;
      try {
        validatedModel = assertSupportedModel(tool, input.data.model ?? chat.model ?? undefined);
      } catch (error) {
        return {
          code: 400 as const,
          error: error instanceof Error ? error.message : '지원되지 않는 모델입니다.',
        };
      }

      const rootPath = allowedRoot(project.rootPath);
      if (!rootPath || rootPath !== chat.root_path) {
        return { code: 403 as const, error: '이 대화에 연결된 프로젝트 경로가 변경되었습니다.' };
      }
      if (db.prepare("SELECT 1 FROM jobs WHERE type = ? AND status IN ('queued', 'running') LIMIT 1").get(WORKSPACE_JOB_TYPE)) {
        return { code: 409 as const, error: '실행 중인 작업이 있습니다.' };
      }
      if (core.orchestration.hasExecutingRunForProject(project.id)) {
        return { code: 409 as const, error: '이 프로젝트에서 실행 중인 오케스트레이션이 있어 동시에 수정할 수 없습니다.' };
      }
      if (validatedModel && validatedModel !== chat.model) {
        db.prepare('UPDATE workspace_conversations SET model = ?, updated_at = ? WHERE id = ? AND project_id = ?').run(
          validatedModel,
          new Date().toISOString(),
          chat.id,
          project.id,
        );
      }
      const job = core.jobs.enqueue({
        projectId: project.id,
        type: WORKSPACE_JOB_TYPE,
        workerType: workerTypeForTool(tool),
        requestedBy: 'workspace-owner',
        payload: {
          chatId: chat.id,
          tool,
          model: validatedModel ?? null,
          rootPath,
          ...input.data,
        },
      });
      return { code: 202 as const, id: job.id };
    });
    return reply.code(result.code).send('error' in result ? { error: result.error } : { id: result.id });
  });

  app.get<{ Params: ChatParams & { jobId: string } }>(root + '/:id/turns/:jobId/patch', read, async (req, reply) => {
    const target = resolve(req.params);
    const job = core.jobs.getById(req.params.jobId);
    if (!target || !job || job.projectId !== target.project.id || job.type !== WORKSPACE_JOB_TYPE || job.payload.chatId !== target.chat.id) {
      return reply.code(404).send({ error: '변경 내용을 찾을 수 없습니다.' });
    }
    return { patch: job.result?.patch ?? '', baseCommit: job.result?.baseCommit ?? null };
  });
}
