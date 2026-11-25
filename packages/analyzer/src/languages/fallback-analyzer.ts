import path from 'node:path';
import { makeDirKey, makeFileKey } from '@devatlas/shared';
import type { AnalyzedEdge, AnalyzedNode, AnalyzerContext, LanguageAnalyzer, ScannedFile } from '../types.js';

export class FallbackFileAnalyzer implements LanguageAnalyzer {
  public readonly id = 'fallback';

  public supports(): boolean {
    return true;
  }

  public async analyze(
    files: ScannedFile[],
    _context: AnalyzerContext,
  ): Promise<{ nodes: AnalyzedNode[]; edges: AnalyzedEdge[] }> {
    const nodes: AnalyzedNode[] = [];
    const edges: AnalyzedEdge[] = [];

    for (const file of files) {
      const fileKey = makeFileKey(file.relativePath);
      const dirPosix = path.posix.dirname(file.relativePath);
      const parentKey = dirPosix === '.' ? file.categoryKey : makeDirKey(dirPosix);
      const totalLines = file.content.split(/\r?\n/).length;

      nodes.push({
        canonicalKey: fileKey,
        kind: 'file',
        name: path.posix.basename(file.relativePath),
        filePath: file.relativePath,
        parentKey,
        categoryKey: file.categoryKey,
        language: file.language,
        startLine: 1,
        endLine: totalLines,
        signature: null,
        exported: false,
        contentHash: file.contentHash,
        metadata: { sizeBytes: file.sizeBytes },
      });
    }

    return { nodes, edges };
  }
}
