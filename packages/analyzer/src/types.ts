import type { CodeEdgeKind, CodeNodeKind, EdgeResolution } from '@devatlas/shared';

export interface ScannedFile {
  relativePath: string; // 항상 POSIX 경로 (예: packages/core/src/db.ts)
  fullPath: string;
  extension: string;
  language: string;
  sizeBytes: number;
  contentHash: string;
  categoryKey: string;
  categoryName: string;
  content: string;
}

export interface AnalyzedNode {
  canonicalKey: string;
  kind: CodeNodeKind;
  name: string;
  filePath: string | null;
  parentKey: string | null;
  categoryKey: string;
  language: string | null;
  startLine: number | null;
  endLine: number | null;
  signature: string | null;
  exported: boolean;
  contentHash: string | null;
  metadata?: Record<string, unknown>;
}

export interface AnalyzedEdge {
  sourceKey: string;
  targetKey: string;
  kind: CodeEdgeKind;
  resolution: EdgeResolution;
  weight?: number;
  metadata?: Record<string, unknown>;
}

export interface AnalyzerContext {
  rootPath: string;
  allFiles: ScannedFile[];
  fileByPath: Map<string, ScannedFile>;
}

export interface LanguageAnalyzer {
  id: string;
  supports(file: ScannedFile): boolean;
  analyze(
    files: ScannedFile[],
    context: AnalyzerContext,
  ): Promise<{ nodes: AnalyzedNode[]; edges: AnalyzedEdge[] }>;
}

export interface AnalyzeOptions {
  maxFileSizeBytes?: number;
  onProgress?: (progress: number, message: string) => void;
}

export interface AnalyzerResult {
  fileCount: number;
  nodes: AnalyzedNode[];
  edges: AnalyzedEdge[];
  stats: {
    languages: Record<string, number>;
    categories: number;
    symbols: number;
    imports: number;
    calls: number;
    warnings: string[];
  };
}
