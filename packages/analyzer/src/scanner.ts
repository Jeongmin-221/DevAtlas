import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import ignore from 'ignore';
import { normalizePosixPath } from '@devatlas/shared';
import { classifyCategory } from './categorizer.js';
import type { ScannedFile } from './types.js';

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

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.svg',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.zip', '.tar', '.gz', '.7z', '.rar',
  '.pdf', '.exe', '.dll', '.so', '.dylib', '.wasm', '.db', '.sqlite',
  '.mp3', '.mp4', '.mov', '.avi', '.wav',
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

export function scanProjectFiles(rootPath: string, maxFileSizeBytes = 1024 * 1024): ScannedFile[] {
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

  const results: ScannedFile[] = [];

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
      if (entry.name === 'package-lock.json' || entry.name === 'yarn.lock' || entry.name === 'pnpm-lock.yaml') {
        continue;
      }
      if (ig.ignores(relPosix)) continue;

      const ext = path.extname(entry.name).toLowerCase();
      if (BINARY_EXTENSIONS.has(ext)) continue;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }
      if (stat.size > maxFileSizeBytes) continue;

      let rawBuf: Buffer;
      try {
        rawBuf = fs.readFileSync(fullPath);
      } catch {
        continue;
      }
      // 널 바이트 포함 바이너리 파일 제외
      if (rawBuf.subarray(0, 512).includes(0)) continue;

      const content = rawBuf.toString('utf8');
      const { categoryKey, categoryName } = classifyCategory(relPosix);

      results.push({
        relativePath: relPosix,
        fullPath,
        extension: ext,
        language: detectLanguage(ext),
        sizeBytes: stat.size,
        contentHash: hashNormalizedText(content),
        categoryKey,
        categoryName,
        content,
      });
    }
  };

  walk(resolvedRoot);
  return results;
}
