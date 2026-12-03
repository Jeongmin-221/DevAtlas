import path from 'node:path';
import { makeDirKey } from '@devatlas/shared';
import { FallbackFileAnalyzer } from './languages/fallback-analyzer.js';
import { PythonAnalyzer } from './languages/python-analyzer.js';
import { TypeScriptAnalyzer } from './languages/typescript-analyzer.js';
import { scanProjectWorkspace } from './scanner.js';
import { annotateRolesAndFeatures } from './role-classifier.js';
import { detectExternalServices } from './service-detector.js';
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
export * from './classifier.js';
export * from './service-detector.js';
export * from './scanner.js';
export * from './role-classifier.js';

export function createDefaultAnalyzers(): LanguageAnalyzer[] {
  return [new TypeScriptAnalyzer(), new PythonAnalyzer(), new FallbackFileAnalyzer()];
}

export async function analyzeCodebase(
  rootPath: string,
  options?: AnalyzeOptions,
): Promise<AnalyzerResult> {
  const report = options?.onProgress ?? (() => {});
  report(10, '프로젝트 파일 스캔 및 코드/문서 분류 중...');

  const scanResult = scanProjectWorkspace(rootPath, options?.maxFileSizeBytes);
  const allFiles = scanResult.codeFiles;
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
  const categoryStats = new Map<string, { executable: number; auxiliary: number }>();
  for (const file of allFiles) {
    const cs = categoryStats.get(file.categoryKey) ?? { executable: 0, auxiliary: 0 };
    if (file.fileClass === 'auxiliary_code') cs.auxiliary += 1;
    else cs.executable += 1;
    categoryStats.set(file.categoryKey, cs);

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
        metadata: {},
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
        const scanned = n.filePath ? fileByPath.get(n.filePath) : undefined;
        const enrichedNode: AnalyzedNode = scanned
          ? {
              ...n,
              metadata: {
                ...(n.metadata ?? {}),
                fileClass: scanned.fileClass,
                isAuxiliary: scanned.fileClass === 'auxiliary_code',
              },
            }
          : n;
        nodeMap.set(enrichedNode.canonicalKey, enrichedNode);
        if (enrichedNode.kind === 'file' && enrichedNode.parentKey) {
          rawEdges.push({
            sourceKey: enrichedNode.parentKey,
            targetKey: enrichedNode.canonicalKey,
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

  report(88, '파일 역할 · 기능 분류 중 (정적 근거)...');
  // 역할(기술 축) · 기능(서비스 축) 판정과 API 요청 → 엔드포인트 추론 엣지 (LLM 없음)
  const roleAnalysis = annotateRolesAndFeatures(allFiles, nodeMap, rawEdges);

  report(90, '의존성 그래프 정규화 및 집계 중...');

  // 3. 유효한 노드를 가리키는 엣지만 남기고 중복 엣지 가중치 집계
  const edgeMap = new Map<string, AnalyzedEdge>();
  for (const edge of rawEdges) {
    if (!nodeMap.has(edge.sourceKey) || !nodeMap.has(edge.targetKey)) continue;
    if (edge.sourceKey === edge.targetKey && edge.kind === 'contains') continue;
    const key = `${edge.sourceKey}=>${edge.targetKey}::${edge.kind}`;
    const existing = edgeMap.get(key);
    if (existing) {
      existing.weight = (existing.weight ?? 1) + (edge.weight ?? 1);
    } else {
      edgeMap.set(key, { ...edge, weight: edge.weight ?? 1 });
    }
  }

  for (const [catKey, cs] of categoryStats.entries()) {
    const catNode = nodeMap.get(catKey);
    if (catNode) {
      catNode.metadata = {
        ...(catNode.metadata ?? {}),
        executableFileCount: cs.executable,
        auxiliaryFileCount: cs.auxiliary,
        hasExecutableCode: cs.executable > 0,
        hasAuxiliaryCode: cs.auxiliary > 0,
        isAuxiliaryOnly: cs.executable === 0 && cs.auxiliary > 0,
      };
    }
  }

  const nodes = Array.from(nodeMap.values());
  const edges = Array.from(edgeMap.values());

  const languages: Record<string, number> = {};
  let executableCodeCount = 0;
  let auxiliaryCodeCount = 0;
  for (const f of allFiles) {
    languages[f.language] = (languages[f.language] ?? 0) + 1;
    if (f.fileClass === 'auxiliary_code') auxiliaryCodeCount += 1;
    else executableCodeCount += 1;
  }

  const stats = {
    languages,
    categories: nodes.filter((n) => n.kind === 'category').length,
    symbols: nodes.filter((n) => ['class', 'interface', 'function', 'method'].includes(n.kind)).length,
    imports: edges.filter((e) => e.kind === 'imports').length,
    calls: edges.filter((e) => e.kind === 'calls').length,
    codeRoles: roleAnalysis.roleCounts,
    codeFeatures: roleAnalysis.features,
    apiLinks: roleAnalysis.apiLinks,
    warnings,
    classification: {
      executableCode: executableCodeCount,
      auxiliaryCode: auxiliaryCodeCount,
      developmentDocs: scanResult.documents.length,
      resourcesSkipped: scanResult.resourcesSkipped,
    },
  };

  const detectedServices = detectExternalServices(allFiles);

  report(98, '정적 분석 완료');
  return {
    fileCount: allFiles.length,
    nodes,
    edges,
    documents: scanResult.documents,
    detectedServices,
    stats,
  };
}
