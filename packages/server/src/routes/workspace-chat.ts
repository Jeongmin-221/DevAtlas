import { randomUUID } from 'node:crypto';
import type { CoreContext } from '@devatlas/core';
import type { Job } from '@devatlas/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireScope } from '../auth-middleware.js';
import { WORKSPACE_JOB_TYPE, type WorkspaceResult, type WorkspaceRunner, type WorkspaceTool } from '../workspace-runner.js';

type ProjectParams = { projectId: string };
type ChatParams = ProjectParams & { id: string };
const toolSchema = z.enum(['Codex', 'Claude Code']);
const createSchema = z.object({ name: z.string().trim().min(1).max(200), tool: toolSchema });
const messageSchema = z.object({ message: z.string().trim().min(1).max(8000), requestId: z.string().uuid() });
const historyFilter = `project_id = ? AND type = '${WORKSPACE_JOB_TYPE}'
  AND json_valid(payload_json) AND json_extract(payload_json, '$.chatId') = ?`;

export function makeChatHandler(core: CoreContext, runner: WorkspaceRunner, drafts: Map<string, string>) {
  return async (job: Job, root: string): Promise<Record<string, unknown>> => {
    const { chatId, message, tool } = job.payload;
    const parsedTool = toolSchema.safeParse(tool);
    if (typeof chatId !== 'string' || typeof message !== 'string' || !parsedTool.success) {
      throw new Error('대화 메시지를 읽지 못했습니다.');
    }
    const db = core.database.db;
    const filters = [job.projectId, chatId];
    const older = 'AND rowid < (SELECT rowid FROM jobs WHERE id = ?)';
    const last = db.prepare(`SELECT result_json FROM jobs WHERE ${historyFilter} ${older}
      AND status = 'completed' ORDER BY rowid DESC LIMIT 1`).get(...filters, job.id) as { result_json: string } | undefined;
    const previous = last ? JSON.parse(last.result_json) as WorkspaceResult : undefined;
    const history = db.prepare(`SELECT json_extract(payload_json, '$.message') AS message,
      substr(json_extract(result_json, '$.summary'), 1, 2000) AS answer
      FROM jobs WHERE ${historyFilter} ${older} AND status = 'completed' ORDER BY rowid DESC LIMIT 8`)
      .all(...filters, job.id) as Array<{ message: string; answer: string }>;
    const prompt = history.length
      ? `Continue this DevAtlas conversation in the current checkout. Previous turns are context. Act on the current user message.\n\nConversation history (chronological):\n${JSON.stringify(history.reverse().map(({ message, answer }) => ({ message: message.slice(0, 2000), answer })))}\n\nCurrent user message:\n${message}`
      : message;
    try {
      return { ...await runner.run(root, prompt, {
        tool: parsedTool.data,
        previous,
        onUpdate: (text) => drafts.set(job.id, text.slice(0, 32000)),
      }) };
    } finally {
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
): void {
  const root = '/api/v1/projects/:projectId/workspace-chats';
  const read = { preHandler: [requireScope(core, 'read'), ownerOnly] };
  const write = { preHandler: [requireScope(core, 'write'), ownerOnly] };
  const db = core.database.db;
  const tools: readonly WorkspaceTool[] = runner ? runner.tools ?? ['Codex'] : [];
  const resolve = ({ projectId, id }: ChatParams) => {
    const project = core.projects.resolveProject(projectId);
    if (!project) return null;
    const chat = db.prepare('SELECT id, tool, root_path FROM workspace_conversations WHERE id = ? AND project_id = ?')
      .get(id, project.id) as { id: string; tool: WorkspaceTool; root_path: string } | undefined;
    return chat ? { project, chat } : null;
  };

  app.get<{ Params: ProjectParams }>(root, read, async (req, reply) => {
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    const chats = db.prepare(`SELECT c.id, c.name, c.tool,
      COALESCE((SELECT max(updated_at) FROM jobs j WHERE j.project_id = c.project_id AND
        j.type = '${WORKSPACE_JOB_TYPE}' AND json_valid(j.payload_json) AND json_extract(j.payload_json, '$.chatId') = c.id),
        c.created_at) AS updatedAt
      FROM workspace_conversations c
      WHERE c.project_id = ? ORDER BY updatedAt DESC, c.id ASC`).all(project.id);
    return { chats, tools, canRun: Boolean(allowedRoot(project.rootPath)) };
  });

  app.post<{ Params: ProjectParams }>(root, write, async (req, reply) => {
    const input = createSchema.safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: '제목과 실행 도구를 확인해 주세요.' });
    const project = core.projects.resolveProject(req.params.projectId);
    if (!project) return reply.code(404).send({ error: '프로젝트를 찾을 수 없습니다.' });
    const rootPath = allowedRoot(project.rootPath);
    if (!rootPath) return reply.code(403).send({ error: '실행을 허용한 프로젝트가 아닙니다.' });
    if (!tools.includes(input.data.tool)) return reply.code(503).send({ error: '선택한 도구를 사용할 수 없습니다.' });
    const chat = { id: randomUUID(), name: input.data.name, tool: input.data.tool, updatedAt: new Date().toISOString() };
    db.prepare('INSERT INTO workspace_conversations (id, project_id, name, root_path, tool, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(chat.id, project.id, chat.name, rootPath, chat.tool, chat.updatedAt);
    return reply.code(201).send({ chat });
  });

  app.get<{ Params: ChatParams }>(root + '/:id/turns', read, async (req, reply) => {
    const target = resolve(req.params);
    if (!target) return reply.code(404).send({ error: '대화를 찾을 수 없습니다.' });
    const turns = db.prepare(`SELECT id, status, created_at AS createdAt, error_message AS error,
      json_extract(payload_json, '$.message') AS message,
      substr(json_extract(result_json, '$.summary'), 1, 32000) AS answer,
      length(json_extract(result_json, '$.patch')) > 0 AS hasPatch,
      json_extract(result_json, '$.patchTruncated') AS patchTruncated
      FROM jobs WHERE ${historyFilter} ORDER BY rowid DESC LIMIT 50`).all(target.project.id, target.chat.id);
    return { turns: turns.reverse().map((row) => ({
      ...row, answer: drafts.get(String(row.id)) ?? row.answer, hasPatch: Boolean(row.hasPatch), patchTruncated: Boolean(row.patchTruncated),
    })) };
  });

  app.post<{ Params: ChatParams }>(root + '/:id/turns', write, async (req, reply) => {
    const input = messageSchema.safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: '메시지를 확인해 주세요.' });
    const result = core.database.transaction(() => {
      const target = resolve(req.params);
      if (!target) return { code: 404, error: '대화를 찾을 수 없습니다.' };
      const { project, chat } = target;
      const { tool } = chat;
      const existing = db.prepare(`SELECT id FROM jobs WHERE ${historyFilter}
        AND json_extract(payload_json, '$.requestId') = ?`).get(project.id, chat.id, input.data.requestId);
      if (existing) return { code: 202, id: existing.id };
      if (!tools.includes(tool)) return { code: 503, error: '이 도구를 사용할 수 없습니다.' };
      const rootPath = allowedRoot(project.rootPath);
      if (!rootPath || rootPath !== chat.root_path) return { code: 403, error: '이 대화에 연결된 프로젝트 경로가 변경되었습니다.' };
      if (db.prepare("SELECT 1 FROM jobs WHERE type = ? AND status IN ('queued', 'running') LIMIT 1").get(WORKSPACE_JOB_TYPE)) {
        return { code: 409, error: '실행 중인 작업이 있습니다.' };
      }
      const job = core.jobs.enqueue({
        projectId: project.id, type: WORKSPACE_JOB_TYPE, workerType: tool === 'Codex' ? 'codex' : 'claude-code',
        requestedBy: 'workspace-owner', payload: { chatId: chat.id, tool, rootPath, ...input.data },
      });
      return { code: 202, id: job.id };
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
