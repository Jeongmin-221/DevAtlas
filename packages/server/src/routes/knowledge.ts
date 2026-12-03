import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  CreateKnowledgeInputSchema,
  KnowledgeQuerySchema,
  DocumentCategorySchema,
  KnowledgeStatusSchema,
  KnowledgeTypeSchema,
  UpdateKnowledgeInputSchema,
} from '@devatlas/shared';
import type { CoreContext } from '@devatlas/core';
import { requireScope } from '../auth-middleware.js';

const AttachArtifactBodySchema = z.object({
  fileName: z.string().min(1).max(160),
  contentBase64: z.string(),
  mimeType: z.string().max(120).optional().default('application/octet-stream'),
});

export function registerKnowledgeRoutes(app: FastifyInstance, core: CoreContext): void {
  app.get<{
    Params: { projectId: string };
    Querystring: {
      sessionId?:string;tags?:string;from?:string;to?:string;dateField?:string;sortBy?:string;sortOrder?:string;offset?:string;
      type?: string;
      status?: string;
      docCategory?: string;
      autoCollected?: string;
      sourceExists?: string;
      tag?: string;
      q?: string;
      limit?: string;
    };
  }>(
    '/api/v1/projects/:projectId/knowledge',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const type = req.query.type ? KnowledgeTypeSchema.safeParse(req.query.type) : null;
      const status = req.query.status ? KnowledgeStatusSchema.safeParse(req.query.status) : null;
      const docCategory = req.query.docCategory
        ? DocumentCategorySchema.safeParse(req.query.docCategory)
        : null;
      const limit = req.query.limit ? Number.parseInt(req.query.limit, 10) : undefined;
      const isAutoCollected =
        req.query.autoCollected === 'true'
          ? true
          : req.query.autoCollected === 'false'
            ? false
            : undefined;
      const sourceExists =
        req.query.sourceExists === 'true'
          ? true
          : req.query.sourceExists === 'false'
            ? false
            : undefined;

      const filters=KnowledgeQuerySchema.safeParse({type:req.query.type,status:req.query.status,docCategory:req.query.docCategory,
        sessionId:req.query.sessionId==='none'?null:req.query.sessionId,tags:req.query.tags?.split(',').map(tag=>tag.trim()).filter(Boolean),tag:req.query.tag,
        query:req.query.q,from:req.query.from,to:req.query.to,dateField:req.query.dateField,sortBy:req.query.sortBy,sortOrder:req.query.sortOrder,
        limit:req.query.limit,offset:req.query.offset,isAutoCollected,sourceExists});
      if(!filters.success)return reply.code(400).send({error:filters.error.flatten()});
      const items = core.knowledge.list(project.id,filters.data);

      return { items };
    },
  );

  app.post<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/knowledge',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const parsed = CreateKnowledgeInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }

      const item = core.knowledge.create(project.id, parsed.data);
      return reply.code(201).send({ item });
    },
  );

  app.get<{ Params: { projectId: string; id: string } }>(
    '/api/v1/projects/:projectId/knowledge/:id',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const item = core.knowledge.getById(project.id, req.params.id);
      if (!item) return reply.code(404).send({ error: 'Knowledge item not found' });

      const related = core.links.getRelatedSummary(project.id, 'knowledge', item.id);
      return { item, related };
    },
  );

  app.patch<{ Params: { projectId: string; id: string } }>(
    '/api/v1/projects/:projectId/knowledge/:id',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const parsed = UpdateKnowledgeInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }

      const updated = core.knowledge.update(project.id, req.params.id, parsed.data);
      if (!updated) return reply.code(404).send({ error: 'Knowledge item not found' });
      return { item: updated };
    },
  );

  app.delete<{ Params: { projectId: string; id: string } }>(
    '/api/v1/projects/:projectId/knowledge/:id',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const deleted = core.knowledge.delete(project.id, req.params.id);
      if (!deleted) return reply.code(404).send({ error: 'Knowledge item not found' });
      return { deleted: true, id: req.params.id };
    },
  );

  app.post<{ Params: { projectId: string; id: string } }>(
    '/api/v1/projects/:projectId/knowledge/:id/artifacts',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const parsed = AttachArtifactBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }

      const data = Buffer.from(parsed.data.contentBase64, 'base64');
      if (data.byteLength > 25 * 1024 * 1024) {
        return reply.code(413).send({ error: 'Artifact exceeds 25MB limit' });
      }

      const updated = core.knowledge.attachArtifact(
        project.id,
        req.params.id,
        parsed.data.fileName,
        data,
        parsed.data.mimeType,
      );
      if (!updated) return reply.code(404).send({ error: 'Knowledge item not found' });
      return reply.code(201).send({ item: updated });
    },
  );

  app.get<{ Params: { projectId: string; id: string; relativePath: string } }>(
    '/api/v1/projects/:projectId/knowledge/:id/artifacts/:relativePath',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      try {
        const result = core.knowledge.readArtifact(project.id, req.params.id, req.params.relativePath);
        if (!result) return reply.code(404).send({ error: 'Artifact not found' });
        // Attachments are untrusted, including MIME and names supplied by old clients.
        const name = result.artifact.name.split(String.fromCharCode(92)).join('/').split('/').pop()!
          .replace(/[\x00-\x1f\x7f]/g, '').slice(0, 160) || 'attachment';
        const encoded = encodeURIComponent(name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
        reply.header('Content-Type', 'application/octet-stream');
        reply.header('Content-Disposition', `attachment; filename="download"; filename*=UTF-8''${encoded}`);
        reply.header('X-Content-Type-Options', 'nosniff');
        reply.header('Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'none'");
        reply.header('Cross-Origin-Resource-Policy', 'same-origin');
        reply.header('Cache-Control', 'private, no-store');
        return reply.send(result.data);
      } catch (err) {
        return reply.code(403).send({ error: err instanceof Error ? err.message : String(err) });
      }
    },
  );

  app.delete<{ Params: { projectId: string; id: string; relativePath: string } }>(
    '/api/v1/projects/:projectId/knowledge/:id/artifacts/:relativePath',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const updated = core.knowledge.removeArtifact(project.id, req.params.id, req.params.relativePath);
      if (!updated) return reply.code(404).send({ error: 'Artifact not found' });
      return { item: updated };
    },
  );
}
