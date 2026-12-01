import { execFile, spawn } from 'node:child_process';
import { open, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { constants, existsSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

export const WORKSPACE_JOB_TYPE = 'workspace.codex';
const maxOutput = 256 * 1024;
const codex = '/usr/local/bin/codex';
const git = '/usr/bin/git';
const exec = promisify(execFile);

export interface WorkspaceResult {
  summary: string;
  patch: string;
  baseCommit: string;
  patchTruncated: boolean;
}

export interface WorkspaceRunner {
  roots: ReadonlySet<string>;
  token: string;
  run(root: string, prompt: string): Promise<WorkspaceResult>;
}

export function workspaceRunnerFromEnv(env: NodeJS.ProcessEnv = process.env): WorkspaceRunner | null {
  const token = env.DEVATLAS_WORKSPACE_EXECUTION_TOKEN;
  const authHome = env.DEVATLAS_WORKSPACE_CODEX_HOME;
  if (!token || token.length < 32 || !authHome || !path.isAbsolute(authHome)) return null;
  const roots = new Set((env.DEVATLAS_WORKSPACE_PROJECTS ?? '').split(path.delimiter).filter(path.isAbsolute));
  if (!roots.size || ![codex, git, '/usr/bin/bwrap'].every(existsSync)) return null;
  try {
    const info = statSync(authHome);
    if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077)) return null;
    const auth = statSync(path.join(authHome, 'auth.json'));
    if (!auth.isFile() || auth.uid !== info.uid || (auth.mode & 0o077)) return null;
  } catch {
    return null;
  }
  return { token, roots, run: (root, prompt) => runCodex(root, prompt, authHome) };
}

async function runCodex(root: string, prompt: string, authHome: string): Promise<WorkspaceResult> {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'devatlas-codex-'));
  try {
    const checkout = path.join(temp, 'work');
    const result = path.join(temp, 'result');
    const runtime = path.join(temp, 'runtime');
    await Promise.all([mkdir(result, { mode: 0o700 }), mkdir(runtime, { mode: 0o700 })]);
    const gitEnv = { PATH: '/usr/bin:/bin', HOME: temp, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
    const gitCommand = (args: string[], cwd = temp) => exec(git, ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd, env: gitEnv, timeout: 60_000, maxBuffer: maxOutput,
    });

    let baseCommit: string;
    try {
      const resolved = await realpath(root);
      const top = (await gitCommand(['rev-parse', '--show-toplevel'], resolved)).stdout.trim();
      if (resolved !== root || top !== root) throw new Error('Repository path mismatch');
      await gitCommand(['clone', '--no-local', '--depth=1', '--single-branch', '--no-tags', '--no-recurse-submodules', '--', root, checkout]);
      await gitCommand(['remote', 'remove', 'origin'], checkout);
      baseCommit = (await gitCommand(['rev-parse', 'HEAD'], checkout)).stdout.trim();
    } catch {
      throw new Error('격리된 Git 작업 복사본을 준비하지 못했습니다.');
    }

    const env = {
      PATH: '/usr/local/bin:/usr/bin:/bin',
      HOME: temp,
      CODEX_HOME: authHome,
      XDG_RUNTIME_DIR: runtime,
    };
    const permissions = `{":minimal"="read",${JSON.stringify(checkout)}="write",${JSON.stringify(path.join(checkout, '.git'))}="read"}`;
    const policy = [
      '--ask-for-approval', 'never',
      '-c', 'default_permissions="devatlas"',
      '-c', `permissions.devatlas.filesystem=${permissions}`,
      '-c', 'permissions.devatlas.network.enabled=false',
      '-c', `projects.${JSON.stringify(checkout)}.trust_level="untrusted"`,
      '-c', 'web_search="disabled"',
      '-c', 'features.apps=false',
    ];
    try {
      await exec(codex, [...policy, 'sandbox', '-P', 'devatlas', '--', '/bin/sh', '-eu', '-c',
        'test -w .; test ! -w .git/config; test ! -r "$1"; test ! -e "$2"; test ! -r "$3"',
        'workspace-sandbox-check', path.join(authHome, 'auth.json'), root, `/proc/${process.pid}/environ`,
      ], { cwd: checkout, env, timeout: 15_000, maxBuffer: maxOutput });
    } catch {
      throw new Error('Codex 샌드박스 격리 검사를 통과하지 못했습니다.');
    }
    const args = [
      ...policy, 'exec', '--strict-config', '--ephemeral', '--ignore-user-config', '--ignore-rules',
      '-o', path.join(result, 'message'), '-',
    ];
    await new Promise<void>((resolve, reject) => {
      const child = spawn(codex, args, { cwd: checkout, env, stdio: ['pipe', 'ignore', 'ignore'], timeout: 15 * 60_000, killSignal: 'SIGKILL' });
      child.stdin.on('error', () => {}); // Early sandbox or auth failure can close stdin first.
      child.on('error', () => reject(new Error('Codex 실행 환경을 시작하지 못했습니다.')));
      child.on('close', (code, signal) => {
        if (code === 0) resolve();
        else if (signal === 'SIGKILL') reject(new Error('Codex 실행 시간이 초과되었습니다.'));
        else reject(new Error('Codex 실행에 실패했습니다. 인증 또는 격리 환경을 확인해 주세요.'));
      });
      child.stdin.end(prompt);
    });

    const output = await open(path.join(result, 'message'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let summary: string;
    try {
      if (!(await output.stat()).isFile()) throw new Error('Codex 결과 파일을 읽을 수 없습니다.');
      const buffer = Buffer.alloc(maxOutput);
      const { bytesRead } = await output.read(buffer, 0, buffer.length);
      summary = buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      await output.close();
    }

    let patch = '';
    let patchTruncated = false;
    try {
      await gitCommand(['add', '-A', '--', '.'], checkout);
      patch = (await gitCommand(['diff', '--cached', '--no-ext-diff', '--no-textconv', '--binary', 'HEAD', '--'], checkout)).stdout;
    } catch {
      patchTruncated = true;
    }
    return { summary, patch, baseCommit, patchTruncated };
  } catch (error) {
    if (error instanceof Error && 'code' in error) throw new Error('Codex 결과를 읽거나 작업 복사본을 준비하지 못했습니다.');
    throw error;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
