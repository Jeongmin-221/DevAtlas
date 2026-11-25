import path from 'node:path';
import { makeDirKey } from '@devatlas/shared';
import { FallbackFileAnalyzer } from './languages/fallback-analyzer.js';
import { PythonAnalyzer } from './languages/python-analyzer.js';
import { TypeScriptAnalyzer } from './languages/typescript-analyzer.js';
import { scanProjectFiles } from './scanner.js';
import type {
  AnalyzedEdge,
  AnalyzedNode,
  AnalyzeOptions,
  AnalyzerContext,
  AnalyzerResult,
  LanguageAnalyzer,
  ScannedFile,
} from './types.js';

export * from './types.js';
export * from './categorizer.js';
export * from './scanner.js';

export function createDefaultAnalyzers(): LanguageAnalyzer[] {
  return [new TypeScriptAnalyzer(), new PythonAnalyzer(), new FallbackFileAnalyzer()];
}

export async function analyzeCodebase(
  rootPath: string,
  options?: AnalyzeOptions,
): Promise<AnalyzerResult> {
  const report = options?.onProgress ?? (() => {});
  report(10, '프로젝트 파일 스캔 중...');

  const allFiles = scanProjectFiles(rootPath, options?.maxFileSizeBytes);
  const fileByPath = new Map<string, ScannedFile>(allFiles.map((f) => [f.relativePath, f]));

  const context: AnalyzerContext = {
    rootPath: path.resolve(rootPath),
    allFiles,
    fileByPath,
  };

  const nodeMap = new Map<string, AnalyzedNode>();
  const rawEdges: AnalyzedEdge[] = [];
  const warnings: string[] = [];

  // 1. 카테고리 및 디렉터리 계층 노드 생성
  for (const file of allFiles) {
    if (!nodeMap.has(file.categoryKey)) {
      nodeMap.set(file.categoryKey, {
        canonicalKey: file.categoryKey,
        kind: 'category',
        name: file.categoryName,
        filePath: null,
        parentKey: null,
        categoryKey: file.categoryKey,
        language: null,
        startLine: null,
        endLine: null,
        signature: null,
        exported: false,
        contentHash: null,
      });
    }

    const dirPosix = path.posix.dirname(file.relativePath);
    if (dirPosix !== '.') {
      const segments = dirPosix.split('/').filter(Boolean);
      let prevKey = file.categoryKey;
      let accPath = '';
      for (const seg of segments) {
        accPath = accPath ? `${accPath}/${seg}` : seg;
        const dirKey = makeDirKey(accPath);
        if (!nodeMap.has(dirKey)) {
          nodeMap.set(dirKey, {
            canonicalKey: dirKey,
            kind: 'directory',
            name: seg,
            filePath: accPath,
            parentKey: prevKey,
            categoryKey: file.categoryKey,
            language: null,
            startLine: null,
            endLine: null,
            signature: null,
            exported: false,
            contentHash: null,
          });
          rawEdges.push({
            sourceKey: prevKey,
            targetKey: dirKey,
            kind: 'contains',
            resolution: 'exact',
          });
        }
        prevKey = dirKey;
      }
    }
  }

  report(30, `언어별 정적 AST 분석 시작 (${allFiles.length}개 파일)...`);

  // 2. 언어별 분석기 배정 (각 파일은 첫 번째로 지원하는 분석기 하나에만 배정)
  const analyzers = createDefaultAnalyzers();
  const buckets = new Map<LanguageAnalyzer, ScannedFile[]>();
  for (const analyzer of analyzers) buckets.set(analyzer, []);

  for (const file of allFiles) {
    const chosen = analyzers.find((a) => a.supports(file));
    if (chosen) {
      buckets.get(chosen)!.push(file);
    }
  }

  let completedFiles = 0;
  for (const [analyzer, bucket] of buckets.entries()) {
    if (bucket.length === 0) continue;
    try {
      const res = await analyzer.analyze(bucket, context);
      for (const n of res.nodes) {
        nodeMap.set(n.canonicalKey, n);
        if (n.kind === 'file' && n.parentKey) {
          rawEdges.push({
            sourceKey: n.parentKey,
            targetKey: n.canonicalKey,
            kind: 'contains',
            resolution: 'exact',
          });
        }
      }
      rawEdges.push(...res.edges);
    } catch (err) {
      warnings.push(
        `Analyzer "${analyzer.id}" failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    completedFiles += bucket.length;
    const pct = 30 + Math.round((completedFiles / Math.max(allFiles.length, 1)) * 55);
    report(pct, `${analyzer.id} 분석 완료 (${completedFiles}/${allFiles.length})`);
  }

  report(90, '의존성 그래프 정규화 및 집계 중...');

  // 3. 유효한 노드를 가리키는 엣지만 남기고 중복 엣지 가중치 집계
  const edgeMap = new Map<string, AnalyzedEdge>();
  for (const edge of rawEdges) {
    if (!nodeMap.has(edge.sourceKey) || !nodeMap.has(edge.targetKey)) continue;
    if (edge.sourceKey === edge.targetKey) continue;
    const key = `${edge.sourceKey}=>${edge.targetKey}::${edge.kind}`;
    const existing = edgeMap.get(key);
    if (existing) {
      existing.weight = (existing.weight ?? 1) + (edge.weight ?? 1);
    } else {
      edgeMap.set(key, { ...edge, weight: edge.weight ?? 1 });
    }
  }

  const nodes = Array.from(nodeMap.values());
  const edges = Array.from(edgeMap.values());

  const languages: Record<string, number> = {};
  for (const f of allFiles) {
    languages[f.language] = (languages[f.language] ?? 0) + 1;
  }

  const stats = {
    languages,
    categories: nodes.filter((n) => n.kind === 'category').length,
    symbols: nodes.filter((n) => ['class', 'interface', 'function', 'method'].includes(n.kind)).length,
    imports: edges.filter((e) => e.kind === 'imports').length,
    calls: edges.filter((e) => e.kind === 'calls').length,
    warnings,
  };

  report(98, '정적 분석 완료');
  return {
    fileCount: allFiles.length,
    nodes,
    edges,
    stats,
  };
}
