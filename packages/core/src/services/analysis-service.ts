import { analyzeCodebase } from '@devatlas/analyzer';
import type { AnalysisSnapshot, Job, WorldGrowthEvent } from '@devatlas/shared';
import type { CodeGraphService } from './code-graph-service.js';
import type { CodeWorldService } from './code-world-service.js';
import type { JobRunner } from './job-runner.js';
import type { DocumentSyncSummary, KnowledgeService } from './knowledge-service.js';
import type { ProjectService } from './project-service.js';
import type { SolarSystemService } from './solar-system-service.js';
import type { WikiService } from './wiki-service.js';

export interface RunAnalysisResult {
  snapshot: AnalysisSnapshot;
  wikiSync: { updatedPages: number; staleBlocksCount: number };
  docSync: DocumentSyncSummary;
  worldGrowth?: WorldGrowthEvent;
}

export class AnalysisService {
  public static readonly JOB_TYPE = 'analyze_codebase';

  constructor(
    private readonly projects: ProjectService,
    private readonly codeGraph: CodeGraphService,
    private readonly codeWorld: CodeWorldService,
    private readonly solarSystem: SolarSystemService,
    private readonly knowledge: KnowledgeService,
    private readonly wiki: WikiService,
    private readonly jobs: JobRunner,
  ) {
    this.jobs.registerHandler(AnalysisService.JOB_TYPE, async (job, reportProgress) => {
      const res = await this.executeAnalysis(job.projectId, reportProgress);
      return {
        snapshotId: res.snapshot.id,
        fileCount: res.snapshot.fileCount,
        nodeCount: res.snapshot.nodeCount,
        edgeCount: res.snapshot.edgeCount,
        wikiSync: res.wikiSync,
        docSync: res.docSync,
        worldGrowth: res.worldGrowth,
      };
    });
  }

  public enqueueAnalysis(projectId: string, requestedBy = 'web'): Job {
    const project = this.projects.getById(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    return this.jobs.enqueue({
      projectId: project.id,
      type: AnalysisService.JOB_TYPE,
      workerType: 'analyzer',
      requestedBy,
      payload: { rootPath: project.rootPath },
    });
  }

  public async runAnalysisSync(projectId: string, requestedBy = 'system'): Promise<RunAnalysisResult> {
    const project = this.projects.getById(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    const job = await this.jobs.executeNow({
      projectId: project.id,
      type: AnalysisService.JOB_TYPE,
      workerType: 'analyzer',
      requestedBy,
      payload: { rootPath: project.rootPath },
    });

    if (job.status === 'failed') {
      throw new Error(job.errorMessage ?? 'Codebase analysis failed');
    }

    const snapshotId = String(job.result?.snapshotId ?? '');
    const snapshot = this.codeGraph.getSnapshotById(snapshotId);
    if (!snapshot) {
      throw new Error('Completed analysis snapshot not found');
    }

    return {
      snapshot,
      wikiSync: (job.result?.wikiSync as { updatedPages: number; staleBlocksCount: number }) ?? {
        updatedPages: 0,
        staleBlocksCount: 0,
      },
      docSync: (job.result?.docSync as DocumentSyncSummary) ?? {
        totalScanned: 0,
        createdCount: 0,
        updatedCount: 0,
        unchangedCount: 0,
        missingCount: 0,
      },
      worldGrowth: job.result?.worldGrowth as WorldGrowthEvent | undefined,
    };
  }

  private async executeAnalysis(
    projectId: string,
    reportProgress: (progress: number, message?: string) => void,
  ): Promise<RunAnalysisResult> {
    const project = this.projects.getById(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }

    const gitMeta = this.projects.detectGitMetadata(project.rootPath);
    const runningSnapshot = this.codeGraph.createRunningSnapshot(project.id, {
      commit: gitMeta.commit,
      branch: gitMeta.branch,
    });

    try {
      const result = await analyzeCodebase(project.rootPath, {
        onProgress: (pct, msg) => reportProgress(Math.min(85, pct), msg),
      });

      reportProgress(88, '분석 스냅샷 저장 중...');
      const completed = this.codeGraph.completeSnapshot(project.id, runningSnapshot.id, {
        fileCount: result.fileCount,
        nodes: result.nodes,
        edges: result.edges,
        stats: result.stats,
      });

      reportProgress(92, `개발 문서 자동 수집·동기화 중 (${result.documents.length}건)...`);
      const docSync = this.knowledge.syncCollectedDocuments(project.id, result.documents);

      reportProgress(94, 'Code World 영속 도시 상태 증분 성장 반영 중...');
      const { growth: worldGrowth } = this.codeWorld.syncFromSnapshot(project.id, completed.id);

      reportProgress(96, '태양계 행성 및 외부 서비스 위성 동기화 중...');
      this.solarSystem.ensurePlanetPlacement(project.id);
      this.solarSystem.syncDetectedServices(project.id, result.detectedServices);

      reportProgress(98, 'LLM 위키 Fact 블록 동기화 및 변경 감지 중...');
      const wikiSync = this.wiki.syncFactsFromSnapshot(project.id, completed.id);

      return { snapshot: completed, wikiSync, docSync, worldGrowth };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.codeGraph.failSnapshot(runningSnapshot.id, msg);
      throw err;
    }
  }
}
