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
        .run(project.id, new Date().toISOString(), new Date().toISOString());
      const recovered = ctx.database.recoverInterruptedWork();
      expect(recovered.jobsRecovered).toBe(1);
      expect(ctx.jobs.getById('job_stuck')?.status).toBe('interrupted');
    } finally {
      ctx.close();
    }
  });
});
