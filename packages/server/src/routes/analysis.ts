import { WORKSPACE_JOB_TYPE } from '../workspace-runner.js';
import type { FastifyInstance } from 'fastify';
import {
  UpsertCodeNodeDescriptionInputSchema,
  PERSONAL_LIBRARY_PROJECT_ID,
  type CodeEdgeKind,
} from '@devatlas/shared';
import type { CoreContext } from '@devatlas/core';
import { requireScope, resolveRegisteredDevice } from '../auth-middleware.js';
import type { DeviceConnectionRegistry } from '../device-connections.js';

export function registerAnalysisRoutes(
  app: FastifyInstance,
  core: CoreContext,
  deviceConnections?: DeviceConnectionRegistry,
): void {
  app.post<{ Params: { projectId: string }; Querystring: { sync?: string } }>(
    '/api/v1/projects/:projectId/analyze',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      if (project.id === PERSONAL_LIBRARY_PROJECT_ID) return reply.code(400).send({ error: 'Personal library has no source files to analyze' });
      const actor = req.principal?.name ?? 'web';
      if (req.query.sync === 'true') {
        const result = await core.analysis.runAnalysisSync(project.id, actor);
        return reply.code(200).send(result);
      }

      const job = core.analysis.enqueueAnalysis(project.id, actor);
      return reply.code(202).send({ job });
    },
  );

  app.get<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/snapshots',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      return { snapshots: core.codeGraph.listSnapshots(project.id, 20) };
    },
  );

  app.get<{ Params: { projectId: string }; Querystring: { snapshotId?: string } }>(
    '/api/v1/projects/:projectId/graph',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });

      const graph = core.codeGraph.getGraph(project.id, req.query.snapshotId);
      if (!graph) {
        return { graph: null };
      }
      return { graph };
    },
  );

  // 영속 Code World 상태 조회 및 명시적 전체 재생성
  app.get<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/code-world',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const world = core.codeWorld.getWorld(project.id);
      return { world };
    },
  );

  app.post<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/code-world/regenerate',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const result = core.codeWorld.regenerateWorld(project.id);
      if (!result) {
        return reply.code(400).send({ error: 'No completed analysis snapshot available to regenerate Code World' });
      }
      return result;
    },
  );

  app.get<{ Params: { projectId: string }; Querystring: { key?: string } }>(
    '/api/v1/projects/:projectId/nodes/inspect',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const key = req.query.key?.trim();
      if (!key) return reply.code(400).send({ error: 'Missing query parameter: key' });

      const inspected = core.codeGraph.inspectNode(project.id, key);
      if (!inspected) return reply.code(404).send({ error: `Code node not found: ${key}` });
      return inspected;
    },
  );

  app.get<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/nodes/descriptions',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      return { descriptions: core.codeGraph.listNodeDescriptions(project.id) };
    },
  );

  app.put<{ Params: { projectId: string } }>(
    '/api/v1/projects/:projectId/nodes/description',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const parsed = UpsertCodeNodeDescriptionInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.flatten() });
      }
      const actor = req.principal?.name ?? 'web';
      const description = core.codeGraph.upsertNodeDescription(project.id, parsed.data, actor);
      return { description };
    },
  );

  app.delete<{ Params: { projectId: string }; Querystring: { key?: string } }>(
    '/api/v1/projects/:projectId/nodes/description',
    { preHandler: requireScope(core, 'write') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const key = req.query.key?.trim();
      if (!key) return reply.code(400).send({ error: 'Missing query parameter: key' });
      const deleted = core.codeGraph.deleteNodeDescription(project.id, key);
      return { deleted };
    },
  );

  app.get<{
    Params: { projectId: string };
    Querystring: { key?: string; depth?: string; direction?: 'both' | 'upstream' | 'downstream'; kinds?: string };
  }>(
    '/api/v1/projects/:projectId/nodes/trace',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const project = core.projects.resolveProject(req.params.projectId);
      if (!project) return reply.code(404).send({ error: 'Project not found' });
      const key = req.query.key?.trim();
      if (!key) return reply.code(400).send({ error: 'Missing query parameter: key' });

      const depth = req.query.depth ? Number.parseInt(req.query.depth, 10) : 2;
      const direction = req.query.direction ?? 'both';
      const edgeKinds = req.query.kinds
        ? (req.query.kinds.split(',').filter(Boolean) as CodeEdgeKind[])
        : undefined;

      const trace = core.codeGraph.traceDependencies(project.id, key, {
        depth: Number.isFinite(depth) ? depth : 2,
        direction,
        edgeKinds,
      });
      if (!trace) return reply.code(404).send({ error: 'Code node or snapshot not found' });
      return trace;
    },
  );

  app.get<{ Params: { jobId: string } }>(
    '/api/v1/jobs/:jobId',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const job = core.jobs.getById(req.params.jobId);
      if (!job || job.type === WORKSPACE_JOB_TYPE) return reply.code(404).send({ error: 'Job not found' });
      return { job };
    },
  );

  // SSE 진행률 스트림 (홈서버 중앙 분석 진행 상황 실시간 구독)
  app.get<{ Params: { jobId: string } }>(
    '/api/v1/jobs/:jobId/events',
    { preHandler: requireScope(core, 'read') },
    async (req, reply) => {
      const job = core.jobs.getById(req.params.jobId);
      if (!job || job.type === WORKSPACE_JOB_TYPE) return reply.code(404).send({ error: 'Job not found' });

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });

      const send = (data: unknown) => {
        reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
      };

      send({ job });
      if (['completed', 'failed', 'interrupted'].includes(job.status)) {
        reply.raw.end();
        return reply;
      }

      const device = resolveRegisteredDevice(req, core);
      let closed = false;
      let unregisterConn: (() => void) | undefined;
      const closeStream = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        unregisterConn?.();
        try {
          reply.raw.end();
        } catch {
          // ignore
        }
      };

      const unsubscribe = core.jobs.subscribe(job.id, (event) => {
        if (closed) return;
        send(event);
        if (['completed', 'failed', 'interrupted'].includes(event.job.status)) {
          closeStream();
        }
      });

      if (device && deviceConnections) {
        unregisterConn = deviceConnections.register(device.id, closeStream);
      }

      req.raw.on('close', () => {
        closeStream();
      });

      return reply;
    },
  );
}
