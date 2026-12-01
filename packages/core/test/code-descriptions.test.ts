import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCoreContext } from '../src/context.js';

const tmpDirs: string[] = [];

function makeTempCore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-desc-test-'));
  tmpDirs.push(dir);
  const projectRoot = path.join(dir, 'sample-project');
  fs.mkdirSync(path.join(projectRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'src', 'auth.ts'), 'export function verifySession() { return true; }\n');

  const core = createCoreContext(
    {
      authMode: 'disabled',
      dbPath: path.join(dir, 'devatlas.db'),
      artifactsDir: path.join(dir, 'artifacts'),
      allowedProjectRoots: [dir],
    },
    { skipRecovery: true },
  );
  const project = core.projects.create({
    name: 'Sample',
    slug: 'sample',
    rootPath: projectRoot,
  });
  return { core, project, projectRoot };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Code node descriptions', () => {
  it('stores, returns on inspectNode, indexes in search, and tracks staleness across snapshots', () => {
    const { core, project } = makeTempCore();
    try {
      const snap1 = core.codeGraph.createRunningSnapshot(project.id);
      core.codeGraph.completeSnapshot(project.id, snap1.id, {
        fileCount: 1,
        nodes: [
          {
            canonicalKey: 'file:src/auth.ts',
            kind: 'file',
            name: 'auth.ts',
            filePath: 'src/auth.ts',
            parentKey: 'category:src',
            categoryKey: 'category:src',
            language: 'typescript',
            startLine: 1,
            endLine: 1,
            signature: null,
            exported: true,
            contentHash: 'hash-v1',
          },
        ],
        edges: [],
        stats: {},
      });

      const saved = core.codeGraph.upsertNodeDescription(
        project.id,
        {
          canonicalKey: 'file:src/auth.ts',
          summary: '사용자 세션 토큰의 유효성을 검증하는 인증 핵심 모듈입니다.',
          keyPoints: ['세션 쿠키 만료 및 서명 검증', '인증 실패 시 거부 반환'],
          detailsMd: '',
          source: 'ai',
        },
        'agent',
      );
      expect(saved.isStale).toBe(false);
      expect(saved.contentHash).toBe('hash-v1');

      const inspected1 = core.codeGraph.inspectNode(project.id, 'file:src/auth.ts');
      expect(inspected1?.description?.summary).toContain('세션 토큰');
      expect(inspected1?.description?.keyPoints).toHaveLength(2);
      expect(inspected1?.description?.isStale).toBe(false);

      const searchHits = core.search.search(project.id, '세션 토큰', { entityTypes: ['code_node'] });
      expect(searchHits.some((h) => h.entityId === 'file:src/auth.ts')).toBe(true);

      // Re-analysis with updated contentHash preserves description and marks it stale
      const snap2 = core.codeGraph.createRunningSnapshot(project.id);
      core.codeGraph.completeSnapshot(project.id, snap2.id, {
        fileCount: 1,
        nodes: [
          {
            canonicalKey: 'file:src/auth.ts',
            kind: 'file',
            name: 'auth.ts',
            filePath: 'src/auth.ts',
            parentKey: 'category:src',
            categoryKey: 'category:src',
            language: 'typescript',
            startLine: 1,
            endLine: 2,
            signature: null,
            exported: true,
            contentHash: 'hash-v2',
          },
        ],
        edges: [],
        stats: {},
      });

      const inspected2 = core.codeGraph.inspectNode(project.id, 'file:src/auth.ts');
      expect(inspected2?.description?.summary).toContain('세션 토큰');
      expect(inspected2?.description?.isStale).toBe(true);

      const deleted = core.codeGraph.deleteNodeDescription(project.id, 'file:src/auth.ts');
      expect(deleted).toBe(true);
      expect(core.codeGraph.inspectNode(project.id, 'file:src/auth.ts')?.description).toBeNull();
    } finally {
      core.close();
    }
  });
});
