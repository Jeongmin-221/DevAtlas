import fs from 'node:fs';
import path from 'node:path';
import { normalizePosixPath, type KnowledgeArtifact } from '@devatlas/shared';
import { isPathInside } from '../config.js';
import { newId, nowIso } from '../utils/id.js';

export class ArtifactStore {
  constructor(private readonly baseDir: string) {
    fs.mkdirSync(baseDir, { recursive: true });
  }

  private getProjectArtifactsDir(projectId: string): string {
    const safeProject = projectId.replace(/[^a-zA-Z0-9_-]/g, '');
    const dir = path.join(this.baseDir, safeProject, 'artifacts');
    if (!isPathInside(dir, this.baseDir)) {
      throw new Error('Invalid project artifacts directory');
    }
    return dir;
  }

  public saveArtifact(
    projectId: string,
    originalName: string,
    data: Buffer,
    mimeType = 'application/octet-stream',
  ): KnowledgeArtifact {
    const dir = this.getProjectArtifactsDir(projectId);
    fs.mkdirSync(dir, { recursive: true });

    const sanitizedName = path
      .basename(originalName)
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 100) || 'artifact.bin';

    const storedName = `${newId('art')}_${sanitizedName}`;
    const fullPath = path.join(dir, storedName);
    if (!isPathInside(fullPath, dir)) {
      throw new Error('Invalid artifact target path');
    }

    fs.writeFileSync(fullPath, data);

    return {
      name: originalName,
      relativePath: normalizePosixPath(storedName),
      mimeType,
      sizeBytes: data.byteLength,
      createdAt: nowIso(),
    };
  }

  public readArtifact(projectId: string, relativePath: string): Buffer {
    const dir = this.getProjectArtifactsDir(projectId);
    const fullPath = path.resolve(dir, normalizePosixPath(relativePath));
    if (!isPathInside(fullPath, dir)) {
      throw new Error('Artifact path traversal denied');
    }
    return fs.readFileSync(fullPath);
  }

  public deleteArtifact(projectId: string, relativePath: string): void {
    const dir = this.getProjectArtifactsDir(projectId);
    const fullPath = path.resolve(dir, normalizePosixPath(relativePath));
    if (!isPathInside(fullPath, dir)) {
      throw new Error('Artifact path traversal denied');
    }
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  }
}
