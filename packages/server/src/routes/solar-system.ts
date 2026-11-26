import type { FastifyInstance } from 'fastify';
import {
  CreateExternalServiceInputSchema,
  UpdateExternalServiceInputSchema,
} from '@devatlas/shared';
import type { CoreContext } from '@devatlas/core';
import { requireScope } from '../auth-middleware.js';

export function registerSolarSystemRoutes(app: FastifyInstance, core: CoreContext): void {
  // 전체 워크스페이스 태양계(행성 + 외부 서비스 위성) 조회
  app.get(
    '/api/v1/solar-system',
    { preHandler: requireScope(core, 'read') },
    async () => {
      return core.solarSystem.getSolarSystem();
    },
  );

  // 프로젝트별 외부 서비스 목록 조회
  app.get<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/services',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      return { services: core.solarSystem.listServices(project.id) };
    },
  );

  // 프로젝트별 외부 서비스 수동 등록
  app.post<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/services',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const parsed = CreateExternalServiceInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }
      const service = core.solarSystem.createService(project.id, parsed.data);
      return reply.code(201).send({ service });
    },
  );

  // 외부 서비스 수정 (분류 변경, 사용자 확인 전환, 코드 연결 등)
  app.patch<{ Params: { projectId: string; serviceId: string } }>(
    '/api/v1/projects/:projectId/services/:serviceId',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const parsed = UpdateExternalServiceInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }
      const service = core.solarSystem.updateService(project.id, req.params.serviceId, parsed.data);
      if (!service) return reply.code(404).send({ error: 'External service not found' });
      return { service };
    },
  );

  // 외부 서비스 삭제
  app.delete<{ Params: { projectId: string; serviceId: string } }>(
    '/api/v1/projects/:projectId/services/:serviceId',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const deleted = core.solarSystem.deleteService(project.id, req.params.serviceId);
      if (!deleted) return reply.code(404).send({ error: 'External service not found' });
      return { deleted: true, id: req.params.serviceId };
    },
  );
}
