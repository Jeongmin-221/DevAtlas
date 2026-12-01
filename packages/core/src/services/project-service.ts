import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  normalizePosixPath,
  PERSONAL_LIBRARY_PROJECT_ID,
  isSensitiveFile,
  slugify,
  type CreateProjectInput,
  type Project,
  type UpdateProjectInput,
} from '@devatlas/shared';
import { assertProjectPathAllowed, isPathInside, type AppConfig } from '../config.js';
import type { DevAtlasDatabase } from '../storage/db.js';
import { newId, nowIso, sha256Hex } from '../utils/id.js';

interface ProjectRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  root_path: string;
  source_type: 'local' | 'github';
  remote_url: string | null;
  default_branch: string | null;
  repo_fingerprint: string | null;
  sync_status: string;
  last_synced_at: string | null;
  config_json: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectFilePreview {
  filePath: string;
  content: string;
  truncated: boolean;
  totalLines: number;
  sizeBytes: number;
}

export class ProjectService {
  constructor(
    private readonly database: DevAtlasDatabase,
    private readonly config: AppConfig,
  ) {}

  public create(input: CreateProjectInput): Project {
    const resolvedRoot = assertProjectPathAllowed(input.rootPath, this.config);
    if (input.sourceType !== 'github') {
      if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
        throw new Error(`Project root directory does not exist: ${resolvedRoot}`);
      }
    }

    const baseSlug = input.slug ? slugify(input.slug) : slugify(input.name);
    const slug = this.ensureUniqueSlug(baseSlug);
    const id = newId('prj');
    const now = nowIso();

    const gitInfo = this.detectGitMetadata(resolvedRoot);
    const remoteUrl = input.remoteUrl ?? gitInfo.remoteUrl;
    const defaultBranch = input.defaultBranch ?? gitInfo.branch;
    const repoFingerprint = gitInfo.fingerprint;

    this.database.db
      .prepare(
        `INSERT INTO projects (
          id, slug, name, description, root_path, source_type, remote_url,
          default_branch, repo_fingerprint, sync_status, config_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?, ?, ?)`,
      )
      .run(
        id,
        slug,
        input.name.trim(),
        (input.description ?? '').trim(),
        resolvedRoot,
        input.sourceType ?? 'local',
        remoteUrl,
        defaultBranch,
        repoFingerprint,
        JSON.stringify(input.config ?? {}),
        now,
        now,
      );

    return this.getById(id)!;
  }

  public getPersonalLibrary(): Project | null {
    return this.getById(PERSONAL_LIBRARY_PROJECT_ID);
  }

  public ensurePersonalLibrary(): Project {
    return this.database.transaction(() => {
      const existing = this.getPersonalLibrary();
      if (existing) return existing;

      const now = nowIso();
      const slug = this.ensureUniqueSlug('personal-library');
      this.database.db.prepare(
        `INSERT INTO projects (id, slug, name, root_path, source_type, config_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'local', ?, ?, ?)`,
      ).run(
        PERSONAL_LIBRARY_PROJECT_ID, slug, '개인 지식',
        path.join(this.config.dataDir, 'personal-library'),
        JSON.stringify({ hideFromSolarSystem: true }), now, now,
      );
      return this.getPersonalLibrary()!;
    });
  }

  public list(): Project[] {
    const rows = this.database.db
      .prepare('SELECT * FROM projects ORDER BY updated_at DESC, name ASC')
      .all() as unknown as ProjectRow[];
    return rows.map((r) => this.mapRow(r));
  }

  public getById(id: string): Project | null {
    const row = this.database.db
      .prepare('SELECT * FROM projects WHERE id = ?')
      .get(id) as ProjectRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  public getBySlug(slug: string): Project | null {
    const row = this.database.db
      .prepare('SELECT * FROM projects WHERE slug = ?')
      .get(slug) as ProjectRow | undefined;
    return row ? this.mapRow(row) : null;
  }

  public resolveProject(idOrSlug: string): Project | null {
    return this.getById(idOrSlug) ?? this.getBySlug(idOrSlug);
  }

  public update(id: string, input: UpdateProjectInput): Project | null {
    if (id === PERSONAL_LIBRARY_PROJECT_ID) throw new Error('Personal library settings are managed by DevAtlas');
    const existing = this.getById(id);
    if (!existing) return null;

    let nextRoot = existing.rootPath;
    if (input.rootPath !== undefined) {
      nextRoot = assertProjectPathAllowed(input.rootPath, this.config);
      if (existing.sourceType === 'local') {
        if (!fs.existsSync(nextRoot) || !fs.statSync(nextRoot).isDirectory()) {
          throw new Error(`Project root directory does not exist: ${nextRoot}`);
        }
      }
    }

    const updatedAt = nowIso();
    this.database.db
      .prepare(
        `UPDATE projects
         SET name = ?, description = ?, root_path = ?, remote_url = ?,
             default_branch = ?, config_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.name !== undefined ? input.name.trim() : existing.name,
        input.description !== undefined ? input.description.trim() : existing.description,
        nextRoot,
        input.remoteUrl !== undefined ? input.remoteUrl : existing.remoteUrl,
        input.defaultBranch !== undefined ? input.defaultBranch : existing.defaultBranch,
        JSON.stringify(input.config !== undefined ? input.config : existing.config),
        updatedAt,
        id,
      );

    return this.getById(id);
  }

  public delete(id: string): boolean {
    if (id === PERSONAL_LIBRARY_PROJECT_ID) throw new Error('Personal library cannot be deleted as a project');
    const res = this.database.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    this.database.db.prepare('DELETE FROM fts_search WHERE project_id = ?').run(id);
    return Number(res.changes ?? 0) > 0;
  }

  /**
   * 프로젝트 루트 내부의 파일만 안전하게 읽어 소스 코드 미리보기를 반환한다.
   */
  public readProjectFile(project: Project, relativePath: string): ProjectFilePreview {
    if (project.id === PERSONAL_LIBRARY_PROJECT_ID) throw new Error('Personal library has no source files');
    const posixPath = normalizePosixPath(relativePath);
    if (!posixPath || posixPath.split('/').includes('..')) {
      throw new Error('Invalid file path');
    }
    if (isSensitiveFile(posixPath)) throw new Error('Sensitive file access denied');

    const resolvedRoot = assertProjectPathAllowed(project.rootPath, this.config);
    const fullPath = path.resolve(resolvedRoot, ...posixPath.split('/'));

    if (!isPathInside(fullPath, resolvedRoot)) {
      throw new Error('Path traversal denied');
    }

    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      throw new Error(`File not found: ${posixPath}`);
    }

    // 심볼릭 링크가 프로젝트 외부로 벗어나는 것도 차단
    const realRoot = fs.realpathSync(resolvedRoot);
    const realTarget = fs.realpathSync(fullPath);
    if (!isPathInside(realTarget, realRoot)) {
      throw new Error('Symlink path traversal denied');
    }

    if (isSensitiveFile(path.relative(realRoot, realTarget))) {
      throw new Error('Sensitive file access denied');
    }
    const stat = fs.statSync(realTarget);
    const maxBytes = this.config.maxPreviewBytes;
    let buffer: Buffer;
    let truncated = false;

    if (stat.size > maxBytes) {
      const fd = fs.openSync(realTarget, 'r');
      try {
        buffer = Buffer.alloc(maxBytes);
        fs.readSync(fd, buffer, 0, maxBytes, 0);
        truncated = true;
      } finally {
        fs.closeSync(fd);
      }
    } else {
      buffer = fs.readFileSync(realTarget);
    }

    const content = buffer.toString('utf8');
    const totalLines = content.split(/\r?\n/).length;

    return {
      filePath: posixPath,
      content,
      truncated,
      totalLines,
      sizeBytes: stat.size,
    };
  }

  public detectGitMetadata(rootPath: string): {
    remoteUrl: string | null;
    branch: string | null;
    commit: string | null;
    fingerprint: string | null;
  } {
    const runGit = (args: string[]): string | null => {
      try {
        const out = execFileSync('git', ['-C', rootPath, ...args], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 3000,
        });
        return out.trim() || null;
      } catch {
        return null;
      }
    };

    const remoteUrl = runGit(['config', '--get', 'remote.origin.url']);
    const branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    const commit = runGit(['rev-parse', 'HEAD']);
    const rootCommit = runGit(['rev-list', '--max-parents=0', 'HEAD'])?.split(/\r?\n/)[0] ?? null;

    const fingerprintSource = remoteUrl ?? rootCommit;
    const fingerprint = fingerprintSource ? sha256Hex(fingerprintSource).slice(0, 24) : null;

    return { remoteUrl, branch, commit, fingerprint };
  }

  private ensureUniqueSlug(baseSlug: string): string {
    let candidate = baseSlug;
    let counter = 2;
    while (this.getBySlug(candidate) !== null) {
      candidate = `${baseSlug}-${counter}`;
      counter += 1;
    }
    return candidate;
  }

  private mapRow(row: ProjectRow): Project {
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      rootPath: row.root_path,
      sourceType: row.source_type,
      remoteUrl: row.remote_url,
      defaultBranch: row.default_branch,
      repoFingerprint: row.repo_fingerprint,
      syncStatus: row.sync_status,
      lastSyncedAt: row.last_synced_at,
      config: JSON.parse(row.config_json) as Record<string, unknown>,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
