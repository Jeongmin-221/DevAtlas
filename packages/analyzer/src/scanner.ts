import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import ignore from 'ignore';
import { normalizePosixPath } from '@devatlas/shared';
import { classifyCategory } from './categorizer.js';
import {
  classifyDocumentCategory,
  classifyFile,
  extractDocumentSummary,
  extractDocumentTitle,
  isResourceExtension,
  isSensitiveFile,
} from './classifier.js';
import type { CollectedDocument, ScannedFile, ScanWorkspaceResult } from './types.js';

const DEFAULT_IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.idea',
  '.vscode',
]);

const LOCK_FILES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'Cargo.lock',
  'poetry.lock',
]);

const EXT_TO_LANGUAGE: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.py': 'python',
  '.json': 'json',
  '.md': 'markdown',
  '.css': 'css',
  '.scss': 'css',
  '.html': 'html',
  '.sql': 'sql',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.toml': 'toml',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.kt': 'kotlin',
  '.cs': 'csharp',
  '.sh': 'shell',
};

function detectLanguage(ext: string): string {
  return EXT_TO_LANGUAGE[ext.toLowerCase()] ?? 'other';
}

function hashNormalizedText(content: string): string {
  // Windows(CRLF)와 Ubuntu(LF) 간 동일한 해시를 보장
  const normalized = content.replace(/\r\n/g, '\n');
  return createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 16);
}

/**
 * 프로젝트를 읽기 전용으로 스캔하여 실행 코드, 보조 코드/설정, 개발 문서, 리소스를 분류한다.
 * - 원본 파일은 절대 수정·이동·삭제하지 않는다.
 * - .gitignore 및 민감 설정/인증정보 파일은 자동 제외한다.
 */
export function scanProjectWorkspace(
  rootPath: string,
  maxFileSizeBytes = 1024 * 1024,
): ScanWorkspaceResult {
  const resolvedRoot = path.resolve(rootPath);
  const ig = ignore();

  const gitignorePath = path.join(resolvedRoot, '.gitignore');
  if (fs.existsSync(gitignorePath) && fs.statSync(gitignorePath).isFile()) {
    try {
      const rules = fs.readFileSync(gitignorePath, 'utf8');
      ig.add(rules);
    } catch {
      // ignore unreadable .gitignore
    }
  }

  const codeFiles: ScannedFile[] = [];
  const documents: CollectedDocument[] = [];
  let resourcesSkipped = 0;

  const walk = (currentDir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;

      const fullPath = path.join(currentDir, entry.name);
      const relOs = path.relative(resolvedRoot, fullPath);
      const relPosix = normalizePosixPath(relOs);
      if (!relPosix) continue;

      if (entry.isDirectory()) {
        if (DEFAULT_IGNORED_DIRS.has(entry.name)) continue;
        if (ig.ignores(`${relPosix}/`)) continue;
        walk(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;
      if (LOCK_FILES.has(entry.name)) continue;
      if (ig.ignores(relPosix)) continue;
      if (isSensitiveFile(relPosix)) continue;

      const ext = path.extname(entry.name).toLowerCase();
      if (isResourceExtension(ext)) {
        resourcesSkipped += 1;
        continue;
      }

      let stat: fs.Stats;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }
      if (stat.size > maxFileSizeBytes) {
        resourcesSkipped += 1;
        continue;
      }

      let rawBuf: Buffer;
      try {
        rawBuf = fs.readFileSync(fullPath);
      } catch {
        continue;
      }
      // 널 바이트 포함 바이너리 파일은 리소스로 제외
      if (rawBuf.subarray(0, 512).includes(0)) {
        resourcesSkipped += 1;
        continue;
      }

      const content = rawBuf.toString('utf8');
      const fileClass = classifyFile(relPosix, content);

      if (fileClass === 'resource') {
        resourcesSkipped += 1;
        continue;
      }

      const contentHash = hashNormalizedText(content);
      const modifiedAt = stat.mtime.toISOString();

      if (fileClass === 'development_doc') {
        documents.push({
          sourcePath: relPosix,
          title: extractDocumentTitle(relPosix, content),
          summary: extractDocumentSummary(content),
          docCategory: classifyDocumentCategory(relPosix, content),
          contentMd: content,
          contentHash,
          sourceModifiedAt: modifiedAt,
          sizeBytes: stat.size,
        });
        continue;
      }

      const { categoryKey, categoryName } = classifyCategory(relPosix);

      codeFiles.push({
        relativePath: relPosix,
        fullPath,
        extension: ext,
        language: detectLanguage(ext),
        fileClass,
        sizeBytes: stat.size,
        modifiedAt,
        contentHash,
        categoryKey,
        categoryName,
        content,
      });
    }
  };

  walk(resolvedRoot);
  return { codeFiles, documents, resourcesSkipped };
}

export function scanProjectFiles(rootPath: string, maxFileSizeBytes = 1024 * 1024): ScannedFile[] {
  return scanProjectWorkspace(rootPath, maxFileSizeBytes).codeFiles;
}
