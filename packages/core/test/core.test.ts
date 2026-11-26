import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  extractInlineEntityRefs,
  makeFileKey,
  makeSymbolKey,
  normalizePosixPath,
  parseCodeNodeKey,
} from '@devatlas/shared';
import { createCoreContext, loadAppConfig } from '../src/index.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error on Windows locks
    }
  }
});

describe('@devatlas/shared entity keys & inline links', () => {
  it('normalizes Windows and POSIX paths consistently to POSIX', () => {
    expect(normalizePosixPath('src\\core\\services\\db.ts')).toBe('src/core/services/db.ts');
    expect(normalizePosixPath('./packages//web/src/App.tsx/')).toBe('packages/web/src/App.tsx');
    expect(makeFileKey('src\\index.ts')).toBe('file:src/index.ts');
    expect(makeSymbolKey('src\\a.ts', 'Foo.bar')).toBe('symbol:src/a.ts#Foo.bar');
    expect(parseCodeNodeKey('symbol:src/a.ts#Foo.bar')).toEqual({
      prefix: 'symbol',
      path: 'src/a.ts',
      symbol: 'Foo.bar',
    });
  });

  it('extracts inline wiki and knowledge entity references', () => {
    const md =
      'See [[file:src\\core\\db.ts|DB]] and [[symbol:src/a.ts#run]] plus [[knowledge:kn_123]] and [[wiki:architecture]].';
    const refs = extractInlineEntityRefs(md);
    expect(refs).toHaveLength(4);
    expect(refs[0]).toMatchObject({ entityType: 'code_node', targetId: 'file:src/core/db.ts', label: 'DB' });
    expect(refs[1]).toMatchObject({ entityType: 'code_node', targetId: 'symbol:src/a.ts#run' });
    expect(refs[2]).toMatchObject({ entityType: 'knowledge', targetId: 'kn_123' });
    expect(refs[3]).toMatchObject({ entityType: 'wiki_page', targetId: 'architecture' });
  });
});

describe('@devatlas/core config & security', () => {
  it('rejects non-loopback binding when authMode is disabled (Fail-Closed)', () => {
    expect(() =>
      loadAppConfig({
        DEVATLAS_HOST: '100.64.0.10',
        DEVATLAS_AUTH_MODE: 'disabled',
      }),
    ).toThrow(/Security policy violation/);

    const allowed = loadAppConfig({
      DEVATLAS_HOST: '100.64.0.10',
      DEVATLAS_AUTH_MODE: 'token',
    });
    expect(allowed.host).toBe('100.64.0.10');
    expect(allowed.authMode).toBe('token');
  });

  it('enforces DEVATLAS_PROJECTS_BASE_DIR and blocks path traversal on file preview', () => {
    const dataDir = makeTempDir('devatlas-data-');
    const baseProjectsDir = makeTempDir('devatlas-projects-');
    const allowedProjectDir = path.join(baseProjectsDir, 'demo-app');
    const outsideDir = makeTempDir('devatlas-outside-');
    fs.mkdirSync(allowedProjectDir, { recursive: true });
    fs.writeFileSync(path.join(allowedProjectDir, 'hello.ts'), 'export const x = 1;\n');
    fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'TOP_SECRET');

    const ctx = createCoreContext({
      dataDir,
      dbPath: path.join(dataDir, 'devatlas.db'),
      artifactsDir: path.join(dataDir, 'projects'),
      projectsBaseDir: baseProjectsDir,
      authMode: 'disabled',
    });

    try {
      expect(() =>
        ctx.projects.create({ name: 'Outside', rootPath: outsideDir, sourceType: 'local' }),
      ).toThrow(/outside DEVATLAS_PROJECTS_BASE_DIR/);

      const project = ctx.projects.create({
        name: 'Demo App',
        rootPath: allowedProjectDir,
        sourceType: 'local',
      });

      const preview = ctx.projects.readProjectFile(project, 'hello.ts');
      expect(preview.content).toContain('export const x = 1');

      expect(() => ctx.projects.readProjectFile(project, '../secret.txt')).toThrow(/Invalid file path/);
    } finally {
      ctx.close();
    }
  });
});

describe('@devatlas/core unified services', () => {
  it('supports auth tokens, scopes, sessions, knowledge artifacts, wiki fact/stale sync, links, and FTS5 search', () => {
    const dataDir = makeTempDir('devatlas-core-data-');
    const repoDir = makeTempDir('devatlas-core-repo-');
    fs.writeFileSync(path.join(repoDir, 'index.ts'), 'export function main() {}');

    const ctx = createCoreContext({
      dataDir,
      dbPath: path.join(dataDir, 'devatlas.db'),
      artifactsDir: path.join(dataDir, 'projects'),
      authMode: 'token',
      bootstrapToken: 'test-admin-secret-token',
    });

    try {
      // 1. Auth & Scopes
      const adminPrincipal = ctx.auth.verifyToken('test-admin-secret-token');
      expect(adminPrincipal).not.toBeNull();
      expect(ctx.auth.hasScope(adminPrincipal!.scopes, 'admin')).toBe(true);

      const readOnly = ctx.auth.createToken('phone-reader', ['read']);
      const readPrincipal = ctx.auth.verifyToken(readOnly.token);
      expect(readPrincipal?.name).toBe('phone-reader');
      expect(ctx.auth.hasScope(readPrincipal!.scopes, 'read')).toBe(true);
      expect(ctx.auth.hasScope(readPrincipal!.scopes, 'write')).toBe(false);

      const session = ctx.auth.createSession(readOnly.summary.id, 1);
      expect(ctx.auth.verifySession(session.sessionToken)?.name).toBe('phone-reader');
      ctx.auth.revokeToken(readOnly.summary.id);
      expect(ctx.auth.verifyToken(readOnly.token)).toBeNull();
      expect(ctx.auth.verifySession(session.sessionToken)).toBeNull();

      // 2. Project & Code Snapshot
      const project = ctx.projects.create({
        name: 'Alpha Workspace',
        rootPath: repoDir,
        sourceType: 'local',
      });

      const snap1 = ctx.codeGraph.createRunningSnapshot(project.id);
      ctx.codeGraph.completeSnapshot(project.id, snap1.id, {
        fileCount: 1,
        nodes: [
          {
            canonicalKey: 'category:src',
            kind: 'category',
            name: 'src',
            filePath: null,
            parentKey: null,
            categoryKey: 'category:src',
            language: null,
            startLine: null,
            endLine: null,
            signature: null,
            exported: false,
            contentHash: null,
          },
          {
            canonicalKey: 'file:src/index.ts',
            kind: 'file',
            name: 'index.ts',
            filePath: 'src/index.ts',
            parentKey: 'category:src',
            categoryKey: 'category:src',
            language: 'typescript',
            startLine: 1,
            endLine: 1,
            signature: null,
            exported: true,
            contentHash: 'hash_v1',
          },
        ],
        edges: [],
        stats: { languages: { typescript: 1 } },
      });

      // 3. Knowledge + Artifact + Inline Links
      const kn = ctx.knowledge.create(project.id, {
        type: 'decision',
        title: 'Tailnet 기반 중앙 저장소 채택',
        summary: 'SQLite WAL 모드와 외부 저장소 분리 결정',
        contentMd: '핵심 파일은 [[file:src/index.ts]] 입니다.',
        tags: ['architecture', 'sqlite'],
        sourceTool: 'claude-code',
      });
      const knWithArtifact = ctx.knowledge.attachArtifact(
        project.id,
        kn.id,
        'benchmark.log',
        Buffer.from('latency=4ms'),
        'text/plain',
      );
      expect(knWithArtifact?.artifacts).toHaveLength(1);
      // Git 대상 저장소(repoDir)에는 아무 파일도 추가되지 않아야 함
      expect(fs.readdirSync(repoDir)).toEqual(['index.ts']);

      // 4. Wiki Fact Sync + AI Inference Protection + Staleness Detection
      const sync1 = ctx.wiki.syncFactsFromSnapshot(project.id, snap1.id);
      expect(sync1.updatedPages).toBe(2);

      // AI가 overview 문서에 추론 블록 추가 (fact 블록은 보호됨)
      const aiUpdated = ctx.wiki.upsertPage(
        project.id,
        {
          slug: 'overview',
          category: 'overview',
          title: 'Alpha Workspace 프로젝트 개요',
          status: 'published',
          blocks: [
            {
              blockType: 'fact',
              heading: 'AI가 임의로 작성 시도한 팩트',
              contentMd: '[[file:src/index.ts]]는 엔트리포인트 역할을 수행합니다.',
              provenance: 'human_verified',
              confidence: null,
              sourceKeys: ['file:src/index.ts'],
            },
          ],
        },
        { actor: 'mcp:claude', protectFactBlocks: true, forceProvenance: 'ai_inferred' },
      );

      expect(aiUpdated.blocks).toHaveLength(2);
      expect(aiUpdated.blocks[0]?.provenance).toBe('static_analysis');
      expect(aiUpdated.blocks[1]?.provenance).toBe('ai_inferred');
      expect(aiUpdated.blocks[1]?.blockType).toBe('inference');
      expect(aiUpdated.blocks[1]?.isStale).toBe(false);

      // 코드 해시가 바뀐 두 번째 스냅샷 저장 -> AI 추론 블록이 stale로 표시되어야 함
      const snap2 = ctx.codeGraph.createRunningSnapshot(project.id);
      ctx.codeGraph.completeSnapshot(project.id, snap2.id, {
        fileCount: 1,
        nodes: [
          {
            canonicalKey: 'category:src',
            kind: 'category',
            name: 'src',
            filePath: null,
            parentKey: null,
            categoryKey: 'category:src',
            language: null,
            startLine: null,
            endLine: null,
            signature: null,
            exported: false,
            contentHash: null,
          },
          {
            canonicalKey: 'file:src/index.ts',
            kind: 'file',
            name: 'index.ts',
            filePath: 'src/index.ts',
            parentKey: 'category:src',
            categoryKey: 'category:src',
            language: 'typescript',
            startLine: 1,
            endLine: 5,
            signature: null,
            exported: true,
            contentHash: 'hash_v2_changed',
          },
        ],
        edges: [],
        stats: {},
      });

      const sync2 = ctx.wiki.syncFactsFromSnapshot(project.id, snap2.id);
      expect(sync2.staleBlocksCount).toBe(1);
      const overviewAfter = ctx.wiki.getPage(project.id, 'overview')!;
      expect(overviewAfter.status).toBe('needs_review');
      expect(overviewAfter.blocks[1]?.isStale).toBe(true);

      // 5. Cross-Entity Links (Code Node -> Knowledge & Wiki)
      const inspected = ctx.codeGraph.inspectNode(project.id, 'file:src/index.ts');
      expect(inspected?.related.knowledgeItems.some((k) => k.id === kn.id)).toBe(true);
      expect(inspected?.related.wikiPages.some((w) => w.slug === 'overview')).toBe(true);

      // 6. Unified FTS5 + Korean Substring Search
      const searchResults = ctx.search.search(project.id, '중앙 저장소');
      expect(searchResults.some((r) => r.entityType === 'knowledge' && r.entityId === kn.id)).toBe(true);

      // 7. Interrupted Job Recovery
      ctx.database.db
        .prepare(
          `INSERT INTO jobs (id, project_id, type, worker_type, status, progress, requested_by, payload_json, created_at, updated_at)
           VALUES ('job_stuck', ?, 'analyze_codebase', 'analyzer', 'running', 40, 'test', '{}', ?, ?)`,
        )
        .run(project.id, new Date(Date.now() - 10 * 60_000).toISOString(), new Date(Date.now() - 10 * 60_000).toISOString());
      const recovered = ctx.database.recoverInterruptedWork();
      expect(recovered.jobsRecovered).toBe(1);
      expect(ctx.jobs.getById('job_stuck')?.status).toBe('interrupted');
    } finally {
      ctx.close();
    }
  });

  it('auto-collects dev docs on analysis, avoids duplicates, updates changed hashes, marks missing sources, and preserves user knowledge/locks/notes', async () => {
    const dataDir = makeTempDir('devatlas-doc-sync-data-');
    const repoDir = makeTempDir('devatlas-doc-sync-repo-');

    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'src', 'app.ts'), 'export const app = 1;\n', 'utf8');
    fs.writeFileSync(path.join(repoDir, 'README.md'), '# Demo App\n초기 개요입니다.\n', 'utf8');
    fs.writeFileSync(path.join(repoDir, 'docs', 'plan.md'), '# 기획서\n요구사항 v1\n', 'utf8');
    fs.writeFileSync(path.join(repoDir, 'docs', 'temp-note.md'), '# 임시 문서\n곧 삭제될 문서\n', 'utf8');

    const ctx = createCoreContext({
      host: '127.0.0.1',
      port: 3000,
      dataDir,
      dbPath: path.join(dataDir, 'devatlas.db'),
      artifactsDir: path.join(dataDir, 'projects'),
      projectsBaseDir: null,
      authMode: 'token',
      bootstrapToken: 'dat_doc_sync_test',
    });

    try {
      const project = ctx.projects.create({
        name: 'DocSync Test',
        rootPath: repoDir,
        sourceType: 'local',
      });

      const manualKn = ctx.knowledge.create(project.id, {
        type: 'note',
        title: '사용자 수동 메모',
        summary: '절대 덮어쓰면 안 되는 수동 지식',
        contentMd: '직접 작성한 메모 본문',
        tags: ['manual'],
        sourceTool: 'web',
      });

      const run1 = await ctx.analysis.runAnalysisSync(project.id, 'test');
      expect(run1.docSync.createdCount).toBe(3);
      expect(run1.docSync.updatedCount).toBe(0);

      const docsAfterRun1 = ctx.knowledge.list(project.id, { isAutoCollected: true });
      expect(docsAfterRun1).toHaveLength(3);
      const planDoc1 = docsAfterRun1.find((d) => d.sourcePath === 'docs/plan.md')!;
      const tempDoc1 = docsAfterRun1.find((d) => d.sourcePath === 'docs/temp-note.md')!;
      expect(planDoc1.docCategory).toBe('planning_requirements');
      expect(planDoc1.sourceExists).toBe(true);

      ctx.knowledge.update(project.id, planDoc1.id, {expectedRevision:ctx.knowledge.getById(project.id,planDoc1.id)!.revision,
        docCategory: 'technical_design',
        userNotesMd: '실제 구현은 아직 50% 진행됨',
      });
      ctx.links.createLink(project.id, {
        sourceType: 'knowledge',
        sourceId: planDoc1.id,
        targetType: 'code_node',
        targetId: 'file:src/app.ts',
        relation: 'documents',
        createdBy: 'web',
      });

      const run2 = await ctx.analysis.runAnalysisSync(project.id, 'test');
      expect(run2.docSync.createdCount).toBe(0);
      expect(run2.docSync.updatedCount).toBe(0);
      expect(run2.docSync.unchangedCount).toBe(3);

      fs.writeFileSync(path.join(repoDir, 'docs', 'plan.md'), '# 기획서\n요구사항 v2 업데이트\n', 'utf8');
      fs.unlinkSync(path.join(repoDir, 'docs', 'temp-note.md'));

      const run3 = await ctx.analysis.runAnalysisSync(project.id, 'test');
      expect(run3.docSync.updatedCount).toBe(1);
      expect(run3.docSync.missingCount).toBe(1);

      const planDoc3 = ctx.knowledge.getById(project.id, planDoc1.id)!;
      expect(planDoc3.id).toBe(planDoc1.id);
      expect(planDoc3.contentMd).toContain('요구사항 v2 업데이트');
      expect(planDoc3.docCategory).toBe('technical_design');
      expect(planDoc3.docCategoryLocked).toBe(true);
      expect(planDoc3.userNotesMd).toBe('실제 구현은 아직 50% 진행됨');
      expect(ctx.links.getRelatedSummary(project.id, 'knowledge', planDoc1.id).codeNodeKeys).toContain(
        'file:src/app.ts',
      );

      const tempDoc3 = ctx.knowledge.getById(project.id, tempDoc1.id)!;
      expect(tempDoc3).not.toBeNull();
      expect(tempDoc3.sourceExists).toBe(false);

      const manualAfter = ctx.knowledge.getById(project.id, manualKn.id)!;
      expect(manualAfter.contentMd).toBe('직접 작성한 메모 본문');
      expect(manualAfter.isAutoCollected).toBe(false);

      const wikiPage = ctx.wiki.upsertPage(
        project.id,
        {
          slug: 'planning-spec',
          category: 'feature',
          title: '기획 명세 요약',
          status: 'draft',
          blocks: [
            {
              blockType: 'inference',
              heading: '기획 문서 요약',
              contentMd: '기획서 v2 요구사항 요약',
              provenance: 'development_doc',
              confidence: null,
              sourceKeys: [],
            },
          ],
        },
        { actor: 'mcp:test', protectFactBlocks: true, forceProvenance: 'ai_inferred' },
      );
      expect(wikiPage.blocks[0]?.provenance).toBe('development_doc');
    } finally {
      ctx.close();
    }
  });

  it('persists Code World, grows incrementally on code changes, evolves building levels, handles deletions, and restores identically after restart', async () => {
    const dataDir = makeTempDir('devatlas-cw-data-');
    const repoDir = makeTempDir('devatlas-cw-repo-');
    const dbPath = path.join(dataDir, 'devatlas.db');

    fs.mkdirSync(path.join(repoDir, 'src', 'core'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'src', 'core', 'alpha.ts'),
      'export function alphaInit() { return 1; }\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(repoDir, 'src', 'core', 'beta.ts'),
      "import { alphaInit } from './alpha.js';\nexport function betaRun() { return alphaInit() + 1; }\n",
      'utf8',
    );

    const makeCtx = () =>
      createCoreContext({
        host: '127.0.0.1',
        port: 3000,
        dataDir,
        dbPath,
        artifactsDir: path.join(dataDir, 'projects'),
        projectsBaseDir: null,
        authMode: 'token',
        bootstrapToken: 'dat_cw_persist_test',
      });

    let projectId = '';
    let initialAlphaTile = { x: 0, z: 0 };
    let initialAlphaId = '';
    let initialRoadKeys: string[] = [];
    let savedWorldSnapshotJson = '';

    // --- 1~5단계: 최초 생성 -> 신규 파일 추가 -> 기존 파일 규모 증가(발전) -> 파일 삭제 ---
    const ctx1 = makeCtx();
    try {
      const project = ctx1.projects.create({
        name: 'GrowCity Repo',
        rootPath: repoDir,
        sourceType: 'local',
      });
      projectId = project.id;

      // 1. 최초 프로젝트 등록 및 도시 생성
      const run1 = await ctx1.analysis.runAnalysisSync(projectId, 'test');
      expect(run1.worldGrowth?.addedCountries).toBe(1);
      expect(run1.worldGrowth?.addedCities).toBe(1);
      expect(run1.worldGrowth?.addedBuildings).toBe(2);

      const world1 = ctx1.codeWorld.getWorld(projectId)!;
      const country1 = world1.countries['category:src/core']!;
      const city1 = Object.values(country1.cities)[0]!;
      const alpha1 = city1.buildings['file:src/core/alpha.ts']!;
      expect(alpha1).toBeDefined();
      expect(alpha1.level).toBe(1);
      initialAlphaTile = { ...alpha1.tile };
      initialAlphaId = alpha1.id;
      initialRoadKeys = Object.keys(city1.roads);
      expect(initialRoadKeys.length).toBeGreaterThan(4);

      // 2. 신규 코드 파일 추가 후 재분석 -> 기존 건물 위치·ID·도로 유지 + 신규 건물 건설
      fs.writeFileSync(
        path.join(repoDir, 'src', 'core', 'gamma.ts'),
        "import { alphaInit } from './alpha.js';\nexport function gammaCalc() { return alphaInit() * 2; }\n",
        'utf8',
      );
      const run2 = await ctx1.analysis.runAnalysisSync(projectId, 'test');
      expect(run2.worldGrowth?.addedBuildings).toBe(1);
      expect(run2.worldGrowth?.addedCities).toBe(0);

      const world2 = ctx1.codeWorld.getWorld(projectId)!;
      const city2 = Object.values(world2.countries['category:src/core']!.cities)[0]!;
      expect(city2.buildings['file:src/core/alpha.ts']?.id).toBe(initialAlphaId);
      expect(city2.buildings['file:src/core/alpha.ts']?.tile).toEqual(initialAlphaTile);
      expect(city2.buildings['file:src/core/gamma.ts']).toBeDefined();
      for (const rk of initialRoadKeys) {
        expect(city2.roads[rk]).toBeDefined();
      }

      // 3. 기존 파일(alpha.ts) 코드 규모 대폭 증가 -> 동일 위치에서 건물 레벨 발전(1 -> 2 이상)
      const expandedAlpha = [
        'export function alphaInit() { return 1; }',
        'export function alphaStep1() { return 2; }',
        'export function alphaStep2() { return 3; }',
        'export function alphaStep3() { return 4; }',
        'export function alphaStep4() { return 5; }',
        'export class AlphaEngine {',
        '  run() { return alphaInit(); }',
        '  stop() { return 0; }',
        '}',
      ].join('\n');
      fs.writeFileSync(path.join(repoDir, 'src', 'core', 'alpha.ts'), expandedAlpha, 'utf8');

      const run3 = await ctx1.analysis.runAnalysisSync(projectId, 'test');
      expect(run3.worldGrowth?.evolvedBuildings).toBe(1);
      const world3 = ctx1.codeWorld.getWorld(projectId)!;
      const city3 = Object.values(world3.countries['category:src/core']!.cities)[0]!;
      expect(city3.buildings['file:src/core/alpha.ts']?.tile).toEqual(initialAlphaTile);
      expect(city3.buildings['file:src/core/alpha.ts']?.level).toBeGreaterThanOrEqual(2);

      // 4. 파일 삭제(beta.ts) 및 재분석 -> 해당 건물 제거, 도로 및 기존 건물 보존
      fs.unlinkSync(path.join(repoDir, 'src', 'core', 'beta.ts'));
      const run4 = await ctx1.analysis.runAnalysisSync(projectId, 'test');
      expect(run4.worldGrowth?.removedBuildings).toBe(1);
      const world4 = ctx1.codeWorld.getWorld(projectId)!;
      const city4 = Object.values(world4.countries['category:src/core']!.cities)[0]!;
      expect(city4.buildings['file:src/core/beta.ts']).toBeUndefined();
      expect(city4.buildings['file:src/core/alpha.ts']?.tile).toEqual(initialAlphaTile);

      savedWorldSnapshotJson = JSON.stringify(world4);
    } finally {
      ctx1.close();
    }

    // --- 6단계: 서버 재시작(새 CoreContext) 후 동일한 도시 상태 완벽 복원 ---
    const ctx2 = makeCtx();
    try {
      const restored = ctx2.codeWorld.getWorld(projectId)!;
      expect(JSON.stringify(restored)).toBe(savedWorldSnapshotJson);
      const restoredCity = Object.values(restored.countries['category:src/core']!.cities)[0]!;
      expect(restoredCity.buildings['file:src/core/alpha.ts']?.id).toBe(initialAlphaId);
      expect(restoredCity.buildings['file:src/core/alpha.ts']?.tile).toEqual(initialAlphaTile);
      expect(restoredCity.buildings['file:src/core/alpha.ts']?.level).toBeGreaterThanOrEqual(2);
    } finally {
      ctx2.close();
    }
  });

  it('persists Solar System planet placements and external service satellites across re-analysis, project changes, and server restart', async () => {
    const dataDir = makeTempDir('devatlas-solar-data-');
    const repoA = makeTempDir('devatlas-solar-repo-a-');
    const repoB = makeTempDir('devatlas-solar-repo-b-');
    const dbPath = path.join(dataDir, 'devatlas.db');

    fs.mkdirSync(path.join(repoA, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(repoA, 'src', 'ai.ts'),
      [
        "import OpenAI from 'openai';",
        "import lodash from 'lodash';",
        'export const keyName = process.env.OPENAI_API_KEY;',
        'export const stripeKey = process.env.STRIPE_SECRET_KEY;',
        'export const client = new OpenAI({ apiKey: keyName });',
        'export const util = lodash;',
      ].join('\n'),
      'utf8',
    );
    // 실제 시크릿 값이 포함된 .env.example 형식의 문자열이라도 시크릿 값은 절대 저장되지 않아야 함
    fs.writeFileSync(
      path.join(repoA, 'src', 'config.ts'),
      'export const endpoint = "https://api.openai.com/v1/responses";\n',
      'utf8',
    );

    fs.mkdirSync(path.join(repoB, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repoB, 'src', 'index.ts'), 'export const hello = "world";\n', 'utf8');

    const makeCtx = () =>
      createCoreContext({
        host: '127.0.0.1',
        port: 3000,
        dataDir,
        dbPath,
        artifactsDir: path.join(dataDir, 'projects'),
        projectsBaseDir: null,
        authMode: 'token',
        bootstrapToken: 'dat_solar_test',
      });

    let projectAId = '';
    let initialPlacementA: { orbitIndex: number; orbitRadius: number; angleRad: number; planetSeed: number } | null =
      null;
    let manualServiceId = '';

    const ctx1 = makeCtx();
    try {
      const pA = ctx1.projects.create({ name: 'Atlas Alpha', rootPath: repoA, sourceType: 'local' });
      const pB = ctx1.projects.create({ name: 'Atlas Beta', rootPath: repoB, sourceType: 'local' });
      projectAId = pA.id;

      await ctx1.analysis.runAnalysisSync(pA.id, 'test');
      await ctx1.analysis.runAnalysisSync(pB.id, 'test');

      const overview1 = ctx1.solarSystem.getSolarSystem();
      expect(overview1.satelliteGroupThreshold).toBe(4);
      expect(overview1.planets).toHaveLength(2);

      const planetA1 = overview1.planets.find((p) => p.projectId === pA.id)!;
      initialPlacementA = {
        orbitIndex: planetA1.orbitIndex,
        orbitRadius: planetA1.orbitRadius,
        angleRad: planetA1.angleRad,
        planetSeed: planetA1.planetSeed,
      };

      // 보수적 외부 서비스 자동 탐지 검증: OpenAI + Stripe 탐지, 일반 라이브러리(lodash)는 제외
      const detectedNames = planetA1.services.map((s) => s.name.toLowerCase());
      expect(detectedNames.some((n) => n.includes('openai'))).toBe(true);
      expect(detectedNames.some((n) => n.includes('stripe'))).toBe(true);
      expect(detectedNames.some((n) => n.includes('lodash'))).toBe(false);

      const openaiSvc = planetA1.services.find((s) => s.name.toLowerCase().includes('openai'))!;
      expect(openaiSvc.detectionSource).toBe('auto_detected');
      expect(openaiSvc.evidence.some((e) => e.includes('OPENAI_API_KEY'))).toBe(true);

      // 사용자가 자동 탐지 항목을 'user_confirmed'로 확정하고 역할 설명 수정
      const confirmed = ctx1.solarSystem.updateService(pA.id, openaiSvc.id, {
        detectionSource: 'user_confirmed',
        role: '핵심 AI 추론 API',
      });
      expect(confirmed.detectionSource).toBe('user_confirmed');

      // 수동 외부 서비스 위성 추가
      const manual = ctx1.solarSystem.createService(pA.id, {
        name: 'Toss Payments',
        category: 'payment',
        role: '국내 결제 연동',
        docsUrl: 'https://docs.tosspayments.com',
        relatedNodeKeys: [],
      });
      manualServiceId = manual.id;
      expect(manual.detectionSource).toBe('manual');

      // 프로젝트 재분석 시: user_confirmed 상태와 manual 위성이 모두 보존되어야 함
      await ctx1.analysis.runAnalysisSync(pA.id, 'test');
      const servicesAfterReanalysis = ctx1.solarSystem.listServices(pA.id);
      const openaiAfter = servicesAfterReanalysis.find((s) => s.id === openaiSvc.id)!;
      expect(openaiAfter.detectionSource).toBe('user_confirmed');
      expect(openaiAfter.role).toBe('핵심 AI 추론 API');
      expect(servicesAfterReanalysis.some((s) => s.id === manualServiceId)).toBe(true);

      // 다른 프로젝트(pB) 삭제 후에도 pA의 행성 배치(궤도·각도·시드)는 유지되어야 함
      ctx1.projects.delete(pB.id);
      const overviewAfterDelete = ctx1.solarSystem.getSolarSystem();
      expect(overviewAfterDelete.planets).toHaveLength(1);
      const planetA2 = overviewAfterDelete.planets[0]!;
      expect(planetA2.orbitIndex).toBe(initialPlacementA.orbitIndex);
      expect(planetA2.orbitRadius).toBe(initialPlacementA.orbitRadius);
      expect(planetA2.angleRad).toBe(initialPlacementA.angleRad);
      expect(planetA2.planetSeed).toBe(initialPlacementA.planetSeed);
    } finally {
      ctx1.close();
    }

    // 서버 재시작 시뮬레이션 후 행성 배치와 위성 목록 동일 복원 확인
    const ctx2 = makeCtx();
    try {
      const restored = ctx2.solarSystem.getSolarSystem();
      expect(restored.planets).toHaveLength(1);
      const restoredA = restored.planets.find((p) => p.projectId === projectAId)!;
      expect(restoredA.orbitIndex).toBe(initialPlacementA!.orbitIndex);
      expect(restoredA.orbitRadius).toBe(initialPlacementA!.orbitRadius);
      expect(restoredA.angleRad).toBe(initialPlacementA!.angleRad);
      expect(restoredA.planetSeed).toBe(initialPlacementA!.planetSeed);
      expect(restoredA.services.some((s) => s.id === manualServiceId)).toBe(true);
      expect(
        restoredA.services.find((s) => s.name.toLowerCase().includes('openai'))?.detectionSource,
      ).toBe('user_confirmed');
    } finally {
      ctx2.close();
    }
  });
});
