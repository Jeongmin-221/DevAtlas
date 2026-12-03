import { loadAppConfig, type AppConfig } from './config.js';
import { AiSessionService } from './services/ai-session-service.js';
import { AnalysisService } from './services/analysis-service.js';
import { AuthService } from './services/auth-service.js';
import { DeviceAuthService } from './services/device-auth-service.js';
import { CodeGraphService } from './services/code-graph-service.js';
import { CodeWorldService } from './services/code-world-service.js';
import { GitActivityService } from './services/git-activity-service.js';
import { JobRunner } from './services/job-runner.js';
import { WorkSessionService } from './services/work-session-service.js';
import { KnowledgeService } from './services/knowledge-service.js';
import { LinkService } from './services/link-service.js';
import { OrchestrationService } from './services/orchestration-service.js';
import { ProjectService } from './services/project-service.js';
import { SearchService } from './services/search-service.js';
import { SolarSystemService } from './services/solar-system-service.js';
import { WikiService } from './services/wiki-service.js';
import { ArtifactStore } from './storage/artifacts.js';
import { DevAtlasDatabase } from './storage/db.js';

export interface CoreContext {
  config: AppConfig;
  database: DevAtlasDatabase;
  artifacts: ArtifactStore;
  auth: AuthService;
  devices: DeviceAuthService;
  projects: ProjectService;
  search: SearchService;
  links: LinkService;
  codeGraph: CodeGraphService;
  codeWorld: CodeWorldService;
  solarSystem: SolarSystemService;
  knowledge: KnowledgeService;
  sessions: WorkSessionService;
  wiki: WikiService;
  jobs: JobRunner;
  git: GitActivityService;
  analysis: AnalysisService;
  orchestration: OrchestrationService;
  aiSessions: AiSessionService;
  bootstrapTokenGenerated: string | null;
  close: () => void;
}

export function createCoreContext(
  configOverride?: Partial<AppConfig>,
  options?: { dbPathOverride?: string; skipRecovery?: boolean },
): CoreContext {
  const baseConfig = loadAppConfig();
  const config: AppConfig = { ...baseConfig, ...configOverride };
  const dbPath = options?.dbPathOverride ?? config.dbPath;

  const database = new DevAtlasDatabase(dbPath);
  if (!options?.skipRecovery) {
    database.recoverInterruptedWork();
  }

  const artifacts = new ArtifactStore(config.artifactsDir);
  const auth = new AuthService(database);
  const devices = new DeviceAuthService(database);
  const projects = new ProjectService(database, config);
  const search = new SearchService(database);
  const links = new LinkService(database);
  const codeGraph = new CodeGraphService(database, search, links);
  const codeWorld = new CodeWorldService(database, codeGraph);
  const solarSystem = new SolarSystemService(database, projects, codeGraph, codeWorld);
  const sessions = new WorkSessionService(database,links,search);
  const knowledge = new KnowledgeService(database, artifacts, links, search);
  const wiki = new WikiService(database, projects, codeGraph, links, search);
  const jobs = new JobRunner(database);
  const git = new GitActivityService(config);
  const analysis = new AnalysisService(projects, codeGraph, codeWorld, solarSystem, knowledge, wiki, jobs, database);
  const orchestration = new OrchestrationService(database, projects, knowledge);
  const aiSessions = new AiSessionService(database);
  if (!options?.skipRecovery) {
    orchestration.recoverInterruptedRuns();
    aiSessions.recoverInterruptedRuns();
  }

  let bootstrapTokenGenerated: string | null = null;
  if (config.bootstrapToken) {
    auth.ensureBootstrapToken(config.bootstrapToken, 'bootstrap-admin');
  } else if (config.authMode === 'token' && !auth.hasActiveTokens()) {
    // 최초 기동 시 활성 토큰이 하나도 없으면 초기 관리자 토큰 자동 생성
    const created = auth.createToken('initial-admin', ['read', 'write', 'admin']);
    bootstrapTokenGenerated = created.token;
  }

  return {
    config,
    database,
    artifacts,
    auth,
    devices,
    projects,
    search,
    links,
    codeGraph,
    codeWorld,
    solarSystem,
    knowledge,
    sessions,
    wiki,
    jobs,
    git,
    analysis,
    orchestration,
    aiSessions,
    bootstrapTokenGenerated,
    close: () => { jobs.close(); database.checkpointAndClose(); },
  };
}
