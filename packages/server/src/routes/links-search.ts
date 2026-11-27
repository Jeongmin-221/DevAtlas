import type { FastifyInstance } from 'fastify';
import {
  CreateEntityLinkInputSchema,
  KnowledgeQuerySchema,
  EntityTypeSchema,
  type EntityType,
} from '@devatlas/shared';
import {getKnowledgeGraph, type CoreContext} from '@devatlas/core';
import {z} from 'zod';
import { requireScope } from '../auth-middleware.js';

export function registerLinkAndSearchRoutes(app: FastifyInstance, core: CoreContext): void {
  app.get<{Params:{projectId:string};Querystring:unknown}>(
    '/api/v1/projects/:projectId/knowledge-graph',
    {preHandler:requireScope(core,'read')},
    async(req,reply)=>{
      const project=core.projects.resolveProject(req.params.projectId);
      if(!project)return reply.code(404).send({error:'Project not found'});
      const query=z.object({type:EntityTypeSchema,id:z.string().min(1),depth:z.coerce.number().int().min(1).max(3).default(2)}).safeParse(req.query);
      if(!query.success)return reply.code(400).send({error:query.error.flatten()});
      const graph=getKnowledgeGraph(core,project.id,query.data.type,query.data.id,query.data.depth);
      if(!graph)return reply.code(404).send({error:'Graph root not found'});
      return {graph};
    },
  );

  app.get<{
    Params: { projectId: string };
    Querystring: { entityType?: string; entityId?: string };
  }>(
    '/api/v1/projects/:projectId/links',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const parsedType = EntityTypeSchema.safeParse(req.query.entityType);
      const entityId = req.query.entityId?.trim();
      if (!parsedType.success || !entityId) {
        return reply.code(400).send({ error: 'Query parameters entityType and entityId are required' });
      }

      const related = core.links.getRelatedSummary(project.id, parsedType.data, entityId);
      return related;
    },
  );

  app.post<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/links',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const parsed = CreateEntityLinkInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }

      const link = core.links.createLink(project.id, {
        ...parsed.data,
        createdBy: parsed.data.createdBy || req.principal?.name || 'web',
      });
      return reply.code(201).send({ link });
    },
  );

  app.delete<{ Params: { projectId: string; linkId: string } }>(
    '/api/v1/projects/:projectId/links/:linkId',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const deleted = core.links.deleteLink(project.id, req.params.linkId);
      if (!deleted) return reply.code(404).send({ error: 'Link not found' });
      return { deleted: true, id: req.params.linkId };
    },
  );

  app.get<{
    Params: { projectId: string };
    Querystring: { q?: string; types?: string; limit?: string; sessionId?:string;type?:string;tag?:string;tags?:string;from?:string;to?:string;dateField?:string };
  }>(
    '/api/v1/projects/:projectId/search',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const q = req.query.q?.trim() ?? '';
      if (!q) return { query: '', results: [] };

      const entityTypes = req.query.types
        ? (req.query.types
            .split(',')
            .map((t) => EntityTypeSchema.safeParse(t.trim()))
            .filter((r): r is { success: true; data: EntityType } => r.success)
            .map((r) => r.data))
        : undefined;

      const limit = req.query.limit ? Number.parseInt(req.query.limit, 10) : 30;
      const hasFilters=['sessionId','type','tag','tags','from','to'].some(k=>k in req.query);
      const filter=KnowledgeQuerySchema.safeParse({sessionId:req.query.sessionId==='none'?null:req.query.sessionId,type:req.query.type,
        tag:req.query.tag,tags:req.query.tags?.split(',').map(tag=>tag.trim()).filter(Boolean),from:req.query.from,to:req.query.to,dateField:req.query.dateField});
      if(!filter.success)return reply.code(400).send({error:filter.error.flatten()});
      const results = core.search.search(project.id, q, {
        knowledgeFilter:hasFilters?filter.data:undefined,
        entityTypes: entityTypes?.length ? entityTypes : undefined,
        limit: Number.isFinite(limit) ? limit : 30,
      });

      return { query: q, results };
    },
  );
}
