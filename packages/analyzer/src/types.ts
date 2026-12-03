import type {
  CodeEdgeKind,
  CodeNodeKind,
  DocumentCategory,
  EdgeResolution,
  ExternalServiceCategory,
  FileClass,
} from '@devatlas/shared';

export interface ScannedFile {
  relativePath: string; // 항상 POSIX 경로 (예: packages/core/src/db.ts)
  fullPath: string;
  extension: string;
  language: string;
  fileClass: FileClass;
  sizeBytes: number;
  modifiedAt: string;
  contentHash: string;
  categoryKey: string;
  categoryName: string;
  content: string;
}

export interface CollectedDocument {
  sourcePath: string; // 항상 POSIX 상대 경로
  title: string;
  summary: string;
  docCategory: DocumentCategory;
  contentMd: string;
  contentHash: string;
  sourceModifiedAt: string;
  sizeBytes: number;
}

export interface ScanWorkspaceResult {
  codeFiles: ScannedFile[];
  documents: CollectedDocument[];
  resourcesSkipped: number;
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

export interface DetectedExternalService {
  name: string;
  category: ExternalServiceCategory;
  role: string;
  docsUrl: string | null;
  evidence: string[];
  relatedNodeKeys: string[];
}

export interface AnalyzerResult {
  fileCount: number;
  nodes: AnalyzedNode[];
  edges: AnalyzedEdge[];
  documents: CollectedDocument[];
  detectedServices: DetectedExternalService[];
  stats: {
    languages: Record<string, number>;
    categories: number;
    symbols: number;
    imports: number;
    calls: number;
    codeRoles?: Partial<Record<string, number>>;
    codeFeatures?: Array<{ key: string; label: string; fileCount: number; roles: Partial<Record<string, number>> }>;
    apiLinks?: number;
    warnings: string[];
    classification: {
      executableCode: number;
      auxiliaryCode: number;
      developmentDocs: number;
      resourcesSkipped: number;
    };
  };
}
