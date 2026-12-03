import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const AuthModeSchema = z.enum(['token', 'disabled']);
const CookieSecureSchema = z.enum(['auto', 'true', 'false']);

export interface AppConfig {
  host: string;
  port: number;
  dataDir: string;
  dbPath: string;
  artifactsDir: string;
  projectsBaseDir: string | null;
  authMode: 'token' | 'disabled';
  deviceAuthEnabled: boolean;
  bootstrapToken: string | null;
  cookieSecure: 'auto' | 'true' | 'false';
  allowedOrigins: string[];
  trustProxy: boolean;
  allowInsecureRemote: boolean;
  maxPreviewBytes: number;
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === 'localhost' ||
    normalized === '::1' ||
    normalized === '[::1]'
  );
}

function parseBool(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value.trim() === '') return defaultValue;
  const lower = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(lower)) return true;
  if (['0', 'false', 'no', 'off'].includes(lower)) return false;
  throw new Error(`Invalid boolean environment value: ${value}`);
}

/**
 * 기기 인증 토글 전용 파서 (Fail-Closed):
 * 정확히 'false'일 때만 비활성화하며, 누락되거나 잘못된 값이면 항상 true(인증 활성화)로 안전하게 동작한다.
 */
export function parseDeviceAuthEnabled(value: string | undefined): boolean {
  if (value === undefined) return true;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'false') return false;
  return true;
}

export function loadAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const host = (env.DEVATLAS_HOST?.trim() || '127.0.0.1');
  const rawPort = env.DEVATLAS_PORT?.trim() || '3000';
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid DEVATLAS_PORT: ${rawPort}`);
  }

  const defaultDataDir = path.join(os.homedir(), '.devatlas');
  const dataDir = path.resolve(env.DEVATLAS_DATA_DIR?.trim() || defaultDataDir);
  const dbPath = path.join(dataDir, 'devatlas.db');
  const artifactsDir = path.join(dataDir, 'projects');

  const rawBaseDir = env.DEVATLAS_PROJECTS_BASE_DIR?.trim();
  const projectsBaseDir = rawBaseDir ? path.resolve(rawBaseDir) : null;

  const authMode = AuthModeSchema.parse((env.DEVATLAS_AUTH_MODE?.trim() || 'token').toLowerCase());
  const deviceAuthEnabled = parseDeviceAuthEnabled(env.DEVATLAS_DEVICE_AUTH_ENABLED);
  const cookieSecure = CookieSecureSchema.parse(
    (env.DEVATLAS_COOKIE_SECURE?.trim() || 'auto').toLowerCase(),
  );
  const bootstrapToken = env.DEVATLAS_BOOTSTRAP_TOKEN?.trim() || null;
  const trustProxy = parseBool(env.DEVATLAS_TRUST_PROXY, false);
  const allowInsecureRemote = parseBool(env.DEVATLAS_ALLOW_INSECURE_REMOTE, false);

  const allowedOrigins = (env.DEVATLAS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const maxPreviewBytes = Number.parseInt(env.DEVATLAS_MAX_PREVIEW_BYTES?.trim() || '524288', 10);

  // Fail-Closed: 비-루프백 호스트(Tailnet IP 포함) 바인딩 시 무인증 실행 차단
  if (!isLoopbackHost(host) && authMode === 'disabled' && !allowInsecureRemote) {
    throw new Error(
      `Security policy violation: DEVATLAS_HOST="${host}" is non-loopback while DEVATLAS_AUTH_MODE="disabled". ` +
        `Enable DEVATLAS_AUTH_MODE=token or explicitly set DEVATLAS_ALLOW_INSECURE_REMOTE=true for local testing only.`,
    );
  }

  return {
    host,
    port,
    dataDir,
    dbPath,
    artifactsDir,
    projectsBaseDir,
    authMode,
    deviceAuthEnabled,
    bootstrapToken,
    cookieSecure,
    allowedOrigins,
    trustProxy,
    allowInsecureRemote,
    maxPreviewBytes: Number.isFinite(maxPreviewBytes) && maxPreviewBytes > 0 ? maxPreviewBytes : 524288,
  };
}

/**
 * 대상 경로가 허용된 기준 디렉터리(baseDir) 내부에 있는지 플랫폼에 무관하게 검증한다.
 */
export function isPathInside(targetPath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);

  if (process.platform === 'win32') {
    const baseLower = resolvedBase.toLowerCase();
    const targetLower = resolvedTarget.toLowerCase();
    return targetLower === baseLower || targetLower.startsWith(`${baseLower}${path.sep}`);
  }

  const rel = path.relative(resolvedBase, resolvedTarget);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function assertProjectPathAllowed(rootPath: string, config: AppConfig): string {
  const resolved = path.resolve(rootPath);
  if (config.projectsBaseDir && !isPathInside(resolved, config.projectsBaseDir)) {
    throw new Error(
      `Project path "${resolved}" is outside DEVATLAS_PROJECTS_BASE_DIR ("${config.projectsBaseDir}").`,
    );
  }
  if (config.projectsBaseDir && fs.existsSync(resolved) && fs.existsSync(config.projectsBaseDir) &&
      !isPathInside(fs.realpathSync(resolved), fs.realpathSync(config.projectsBaseDir))) {
    throw new Error('Project real path access denied');
  }
  return resolved;
}
