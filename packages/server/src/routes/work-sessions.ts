import type { FastifyInstance } from 'fastify';
import { CreateWorkSessionInputSchema, UpdateWorkSessionInputSchema, WorkSessionStatusSchema } from '@devatlas/shared';
import type { CoreContext } from '@devatlas/core';
import { requireScope } from '../auth-middleware.js';
import { z } from 'zod';
export function registerWorkSessionRoutes(app:FastifyInstance,core:CoreContext):void {
  const root='/api/v1/projects/:projectId/sessions';
  app.get<{Params:{projectId:string};Querystring:{status?:string}}>(root,{preHandler:requireScope(core,'read')},async(req,reply)=>{
    const p=core.projects.resolveProject(req.params.projectId);if(!p)return reply.code(404).send({error:'Project not found'});
    const status=WorkSessionStatusSchema.optional().safeParse(req.query.status);if(!status.success)return reply.code(400).send({error:'Invalid status'});
    return{sessions:core.sessions.list(p.id,status.data)};
  });
  app.post<{Params:{projectId:string}}>(root,{preHandler:requireScope(core,'write')},async(req,reply)=>{
    const p=core.projects.resolveProject(req.params.projectId);if(!p)return reply.code(404).send({error:'Project not found'});
    const input=CreateWorkSessionInputSchema.safeParse(req.body);if(!input.success)return reply.code(400).send({error:input.error.flatten()});
    return reply.code(201).send({session:core.sessions.create(p.id,input.data)});
  });
  app.get<{Params:{projectId:string;id:string}}>(root+'/:id',{preHandler:requireScope(core,'read')},async(req,reply)=>{
    const p=core.projects.resolveProject(req.params.projectId);if(!p)return reply.code(404).send({error:'Project not found'});
    const session=core.sessions.get(p.id,req.params.id);if(!session)return reply.code(404).send({error:'Session not found'});
    return{session,items:core.knowledge.list(p.id).filter(k=>k.sessionId===session.id),related:core.links.getRelatedSummary(p.id,'work_session',session.id)};
  });
  app.patch<{Params:{projectId:string;id:string}}>(root+'/:id',{preHandler:requireScope(core,'write')},async(req,reply)=>{
    const p=core.projects.resolveProject(req.params.projectId);if(!p)return reply.code(404).send({error:'Project not found'});
    const input=UpdateWorkSessionInputSchema.safeParse(req.body);if(!input.success)return reply.code(400).send({error:input.error.flatten()});
    const session=core.sessions.update(p.id,req.params.id,input.data);if(!session)return reply.code(404).send({error:'Session not found'});return{session};
  });
  app.delete<{Params:{projectId:string;id:string};Querystring:{expectedRevision?:string}}>(root+'/:id',{preHandler:requireScope(core,'write')},async(req,reply)=>{
    const p=core.projects.resolveProject(req.params.projectId);if(!p)return reply.code(404).send({error:'Project not found'});
    const rev=z.coerce.number().int().positive().safeParse(req.query.expectedRevision);if(!rev.success)return reply.code(428).send({error:'expectedRevision is required'});
    if(!core.sessions.delete(p.id,req.params.id,rev.data))return reply.code(404).send({error:'Session not found'});return{deleted:true};
  });
}
