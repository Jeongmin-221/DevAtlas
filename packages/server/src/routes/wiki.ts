import type { FastifyInstance } from 'fastify';
import { UpsertWikiPageInputSchema, WikiListFilterSchema } from '@devatlas/shared';
import type { CoreContext } from '@devatlas/core';
import { requireScope } from '../auth-middleware.js';

export function registerWikiRoutes(app: FastifyInstance, core: CoreContext): void {
  app.get<{ Params: { projectId: string }; Querystring: unknown }>(
    '/api/v1/projects/:projectId/wiki',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const filter = WikiListFilterSchema.safeParse(req.query);
      if (!filter.success) return reply.code(400).send({ error: filter.error.flatten() });
      const pages = core.wiki.listPages(project.id, filter.data);
      return { pages };
    },
  );

  app.get<{ Params: { projectId: string; pageRef: string } }>(
    '/api/v1/projects/:projectId/wiki/:pageRef',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const page = core.wiki.getPage(project.id, req.params.pageRef);
      if (!page) return reply.code(404).send({ error: 'Wiki page not found' });

      const related = core.links.getRelatedSummary(project.id, 'wiki_page', page.id);
      return { page, related, evidence: core.wiki.evidenceForPage(page) };
    },
  );

  app.post<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/wiki',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const parsed = UpsertWikiPageInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }

      const page = core.wiki.upsertPage(project.id, parsed.data, {
        actor: req.principal?.name ?? 'web',
      });
      return { page };
    },
  );

  app.delete<{ Params: { projectId: string; pageRef: string } }>(
    '/api/v1/projects/:projectId/wiki/:pageRef',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const deleted = core.wiki.deletePage(project.id, req.params.pageRef);
      if (!deleted) return reply.code(404).send({ error: 'Wiki page not found' });
      return { deleted: true, pageRef: req.params.pageRef };
    },
  );

  app.post<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/wiki/sync-facts',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const latest = core.codeGraph.getLatestCompletedSnapshot(project.id);
      if (!latest) {
        return reply.code(400).send({ error: 'No completed analysis snapshot available' });
      }

      const sync = core.wiki.syncFactsFromSnapshot(project.id, latest.id);
      return { snapshotId: latest.id, ...sync };
    },
  );
}
