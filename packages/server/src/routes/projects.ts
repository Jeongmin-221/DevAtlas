import { WORKSPACE_JOB_TYPE } from '../workspace-runner.js';
import type { FastifyInstance } from 'fastify';
import {
  CreateProjectInputSchema,
  UpdateProjectInputSchema,
  UpdateLibraryLayoutLabelsInputSchema,
  PERSONAL_LIBRARY_PROJECT_ID,
} from '@devatlas/shared';
import type { CoreContext } from '@devatlas/core';
import { requireScope } from '../auth-middleware.js';

export function registerProjectRoutes(app: FastifyInstance, core: CoreContext): void {
  app.get('/api/v1/library/personal', { preHandler: requireScope(core, 'read') }, async () => ({
    project: core.projects.getPersonalLibrary(),
  }));

  app.put('/api/v1/library/personal', { preHandler: requireScope(core, 'write') }, async () => ({
    project: core.projects.ensurePersonalLibrary(),
  }));

  app.get('/api/v1/library/layout', { preHandler: requireScope(core, 'read') }, async () => ({
    labels: core.knowledge.getMainLibraryLayoutLabels(),
  }));

  app.put('/api/v1/library/layout', { preHandler: requireScope(core, 'write') }, async (req, reply) => {
    const parsed = UpdateLibraryLayoutLabelsInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    return { labels: core.knowledge.updateMainLibraryLayoutLabels(parsed.data) };
  });

  app.get(
    '/api/v1/projects',
    { preHandler: requireScope(core, 'read') },
    async () => {
      const projects = core.projects.list().filter((p) => p.id !== PERSONAL_LIBRARY_PROJECT_ID).map((p) => ({
        ...p,
        latestSnapshot: core.codeGraph.getLatestCompletedSnapshot(p.id),
      }));
      return { projects };
    },
  );

  app.post(
    '/api/v1/projects',
    { preHandler: requireScope(core, 'admin') },
    async (req, reply) => {
      const parsed = CreateProjectInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }
      try {
        const project = core.projects.create(parsed.data);
        return reply.code(201).send({ project });
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.get<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      return {
        project,
        latestSnapshot: core.codeGraph.getLatestCompletedSnapshot(project.id),
      };
    },
  );

  app.patch<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const parsed = UpdateProjectInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }
      try {
        const updated = core.projects.update(project.id, parsed.data);
        return { project: updated };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.delete<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId',
    { preHandler: requireScope(core, 'admin') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      if (project.id === PERSONAL_LIBRARY_PROJECT_ID) return reply.code(409).send({ error: 'Personal library cannot be deleted as a project' });
      core.projects.delete(project.id);
      return { deleted: true, id: project.id };
    },
  );

  app.get<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/overview',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const latestSnapshot = core.codeGraph.getLatestCompletedSnapshot(project.id);
      const knowledgeCount = core.knowledge.list(project.id, { limit: 500 }).length;
      const wikiPages = core.wiki.listPages(project.id);
      const staleWikiCount = wikiPages.filter((p) => p.blocks.some((b) => b.isStale)).length;
      const recentJobs = core.jobs.listByProject(project.id, 5, WORKSPACE_JOB_TYPE);

      return {
        project,
        latestSnapshot,
        counts: {
          knowledge: knowledgeCount,
          wikiPages: wikiPages.length,
          staleWikiPages: staleWikiCount,
        },
        recentJobs,
      };
    },
  );

  app.get<{ Params: { projectId: string }; Querystring: { path?: string } }>(
    '/api/v1/projects/:projectId/files/preview',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const relPath = req.query.path?.trim();
      if (!relPath) {
        return reply.code(400).send({ error: 'Missing query parameter: path' });
      }

      try {
        const preview = core.projects.readProjectFile(project, relPath);
        return preview;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const statusCode = msg.includes('denied') || msg.includes('Invalid') ? 403 : 404;
        return reply.code(statusCode).send({ error: msg });
      }
    },
  );

  // 읽기 전용 Git 활동 요약 (모바일 홈 대시보드: 원격 반영 커밋 수 · 앞섬/뒤처짐 · 미커밋 파일)
  app.get<{ Params: { projectId: string }; Querystring: { days?: string } }>(
    '/api/v1/projects/:projectId/git/activity',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const requestedDays = req.query.days ?? '7';
      const days = Number(requestedDays);
      if (typeof requestedDays !== 'string' || !/^\d+$/.test(requestedDays) || days < 1 || days > 90) {
        return reply.code(400).send({ error: 'days must be 1-90' });
      }
      return { activity: await core.git.getActivity(project, days) };
    },
  );
}
