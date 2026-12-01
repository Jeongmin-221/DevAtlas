import { createHash, timingSafeEqual } from 'node:crypto';
import { realpathSync } from 'node:fs';
import type { CoreContext } from '@devatlas/core';
import { parseWorkspaceOrder } from '@devatlas/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireScope } from '../auth-middleware.js';
import { registerWorkspaceChatRoutes, makeChatHandler } from './workspace-chat.js';
import { WORKSPACE_JOB_TYPE, type WorkspaceRunner } from '../workspace-runner.js';

const revisionSchema = z.object({ expectedRevision: z.number().int().positive() });
const tokenHash = (value: string) => createHash('sha256').update(value).digest();

export function registerWorkspaceRoutes(app: FastifyInstance, core: CoreContext, runner: WorkspaceRunner | null): void {
  const root = '/api/v1/projects/:projectId/sessions/:id/workspace-run';
  type Params = { projectId: string; id: string };

  const ownerOnly = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    if (!runner) {
      reply.code(503).send({ error: '홈서버에서 작업공간 실행을 활성화해야 합니다.' });
      return;
    }
    const token = req.headers['x-devatlas-execution-token'];
    if (typeof token !== 'string' || !timingSafeEqual(tokenHash(token), tokenHash(runner.token))) {
      reply.code(403).send({ error: '실행 키를 확인해 주세요.' });
    }
  };
  const resolve = (params: Params) => {
    const project = core.projects.resolveProject(params.projectId);
    if (!project) return null;
    const session = core.sessions.get(project.id, params.id);
    return session && { project, session };
  };
  const allowedRoot = (rootPath: string) => {
    try {
      const resolved = realpathSync(rootPath);
      return runner?.roots.has(resolved) ? resolved : null;
    } catch {
      return null;
    }
  };

  const drafts = new Map<string, string>();
  if (runner) {
    const runChat = makeChatHandler(core, runner, drafts);
    core.jobs.registerHandler(WORKSPACE_JOB_TYPE, async (job) => {
      const project = core.projects.getById(job.projectId);
      const rootPath = project && allowedRoot(project.rootPath);
      if (!rootPath || rootPath !== job.payload.rootPath) throw new Error('실행을 허용한 프로젝트 경로가 변경되었습니다.');
      if (typeof job.payload.chatId === 'string') return runChat(job, rootPath);
      const { prompt } = job.payload;
      if (typeof prompt !== 'string') throw new Error('작업 지시를 읽지 못했습니다.');
      return { ...await runner.run(rootPath, prompt) };
    });
  }

  app.get('/api/v1/workspace/capabilities', { preHandler: requireScope(core, 'read') }, async () => ({
    tools: runner ? runner.tools ?? ['Codex'] : [],
  }));

  registerWorkspaceChatRoutes(app, core, runner, ownerOnly, allowedRoot, drafts);

  app.get<{ Params: Params }>(root, { preHandler: [requireScope(core, 'read'), ownerOnly] }, async (req, reply) => {
    const target = resolve(req.params);
    if (!target) return reply.code(404).send({ error: '작업을 찾을 수 없습니다.' });
    const row = core.database.db.prepare(`SELECT id FROM jobs WHERE project_id = ? AND type = ?
      AND json_extract(payload_json, '$.sessionId') = ? ORDER BY rowid DESC LIMIT 1`)
      .get(target.project.id, WORKSPACE_JOB_TYPE, target.session.id) as { id: string } | undefined;
    const job = row && core.jobs.getById(row.id);
    return { run: job ? { id: job.id, status: job.status, result: job.result, error: job.errorMessage } : null };
  });

  app.post<{ Params: Params }>(root, { preHandler: [requireScope(core, 'write'), ownerOnly] }, async (req, reply) => {
    const input = revisionSchema.safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: '작업 버전이 필요합니다.' });
    const result = core.database.transaction(() => {
      const target = resolve(req.params);
      if (!target) return { code: 404, error: '작업을 찾을 수 없습니다.' };
      const { project, session } = target;
      if (session.revision !== input.data.expectedRevision) return { code: 409, error: '작업이 변경되었습니다. 목록을 갱신해 주세요.' };
      const order = parseWorkspaceOrder(session.description);
      if (session.status !== 'active' || order?.tool !== 'Codex' || !order.prompt) {
        return { code: 422, error: '열려 있는 Codex 작업 지시만 실행할 수 있습니다.' };
      }
      const rootPath = allowedRoot(project.rootPath);
      if (!rootPath) return { code: 403, error: '홈서버에서 실행을 허용한 프로젝트가 아닙니다.' };
      if (runner?.tools && !runner.tools.includes('Codex')) return { code: 503, error: 'Codex가 준비되지 않았습니다.' };
      if (core.database.db.prepare("SELECT 1 FROM jobs WHERE type = ? AND status IN ('queued', 'running') LIMIT 1").get(WORKSPACE_JOB_TYPE)) {
        return { code: 409, error: '실행 중인 작업이 있습니다.' };
      }
      const job = core.jobs.enqueue({
        projectId: project.id, type: WORKSPACE_JOB_TYPE, workerType: 'codex',
        requestedBy: 'workspace-owner', payload: { sessionId: session.id, prompt: order.prompt, rootPath },
      });
      return { code: 202, run: { id: job.id, status: job.status, result: null, error: null } };
    });
    return reply.code(result.code).send('error' in result ? { error: result.error } : { run: result.run });
  });
}
