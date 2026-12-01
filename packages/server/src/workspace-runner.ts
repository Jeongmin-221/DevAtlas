import { execFile, spawn } from 'node:child_process';
import { open, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { constants, existsSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';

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

export type WorkspaceTool = 'Codex' | 'Claude Code';
export interface WorkspaceTurnInput {
  tool: WorkspaceTool;
  previous?: WorkspaceResult;
  onUpdate?: (text: string) => void;
}

export interface WorkspaceRunner {
  roots: ReadonlySet<string>;
  token: string;
  tools?: readonly WorkspaceTool[];
  run(root: string, prompt: string, turn?: WorkspaceTurnInput): Promise<WorkspaceResult>;
}

export function workspaceRunnerFromEnv(env: NodeJS.ProcessEnv = process.env): WorkspaceRunner | null {
  const token = env.DEVATLAS_WORKSPACE_EXECUTION_TOKEN;
  if (!token || token.length < 32) return null;
  const roots = new Set((env.DEVATLAS_WORKSPACE_PROJECTS ?? '').split(path.delimiter).filter(path.isAbsolute));
  if (!roots.size || ![git, '/usr/bin/bwrap'].every(existsSync)) return null;

  let codexHome: string | undefined;
  const authHome = env.DEVATLAS_WORKSPACE_CODEX_HOME;
  if (authHome && path.isAbsolute(authHome) && existsSync(codex)) {
    try {
      const dir = statSync(authHome);
      const auth = statSync(path.join(authHome, 'auth.json'));
      if (dir.isDirectory() && dir.uid === process.getuid?.() && !(dir.mode & 0o077) &&
          !existsSync(path.join(authHome, 'config.toml')) &&
          auth.isFile() && auth.uid === dir.uid && !(auth.mode & 0o077)) codexHome = authHome;
    } catch {
      // A missing credential leaves this provider disabled.
    }
  }
  const claudePath = env.DEVATLAS_WORKSPACE_CLAUDE_BIN;
  const claudeKey = env.DEVATLAS_WORKSPACE_CLAUDE_API_KEY;
  const tools: WorkspaceTool[] = [];
  if (codexHome) tools.push('Codex');
  if (claudePath && path.isAbsolute(claudePath) && existsSync(claudePath) && claudeKey) tools.push('Claude Code');
  return {
    token, roots, tools,
    run(root, prompt, turn) {
      if (turn?.tool === 'Claude Code' && tools.includes('Claude Code') && claudePath && claudeKey) {
        return runIsolated(root, prompt, turn, (ctx) => runClaude(ctx, claudePath, claudeKey));
      }
      if ((!turn || turn.tool === 'Codex') && codexHome) {
        return runIsolated(root, prompt, turn, (ctx) => runCodex(ctx, codexHome));
      }
      throw new Error('선택한 도구가 홈서버에서 준비되지 않았습니다.');
    },
  };
}

interface IsolatedRun {
  root: string;
  temp: string;
  checkout: string;
  prompt: string;
  onUpdate?: (text: string) => void;
}

async function runIsolated(
  root: string, prompt: string, turn: WorkspaceTurnInput | undefined,
  run: (ctx: IsolatedRun) => Promise<string>,
): Promise<WorkspaceResult> {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'devatlas-codex-'));
  try {
    const checkout = path.join(temp, 'work');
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
      const previous = turn?.previous;
      if (previous) {
        if (!/^[0-9a-f]{40,64}$/.test(previous.baseCommit) || previous.patchTruncated) throw new Error('Incomplete previous patch');
        if ((await gitCommand(['rev-parse', 'HEAD'], checkout)).stdout.trim() !== previous.baseCommit) {
          await gitCommand(['fetch', '--no-tags', '--depth=1', '--', root, previous.baseCommit], checkout);
        }
        await gitCommand(['checkout', '--detach', previous.baseCommit], checkout);
        if (previous.patch) {
          const patchFile = path.join(temp, 'previous.patch');
          await writeFile(patchFile, previous.patch, { mode: 0o600 });
          await gitCommand(['apply', '--binary', '--', patchFile], checkout);
        }
      }
      baseCommit = (await gitCommand(['rev-parse', 'HEAD'], checkout)).stdout.trim();
    } catch {
      throw new Error('격리된 Git 작업 복사본을 준비하지 못했습니다.');
    }

    const summary = await run({ root, temp, checkout, prompt, onUpdate: turn?.onUpdate });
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
    if (error instanceof Error && 'code' in error) throw new Error('도구 결과를 읽거나 작업 복사본을 준비하지 못했습니다.');
    throw error;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}


async function runCodex(ctx: IsolatedRun, authHome: string): Promise<string> {
  const { temp, checkout, root } = ctx;
  const runtime = path.join(temp, 'runtime');
  await mkdir(runtime, { mode: 0o700 });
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
    '-c', `projects={${JSON.stringify(checkout)}={trust_level="untrusted"}}`,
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
  if (ctx.onUpdate) return runCodexConversation(ctx, env, policy);
  const result = path.join(temp, 'result');
  await mkdir(result, { mode: 0o700 });
  const args = [
    ...policy, 'exec', '--strict-config', '--ephemeral', '--ignore-user-config', '--ignore-rules',
    '-o', path.join(result, 'message'), '-',
  ];
  const updates = await runJson(codex, [...args.slice(0, -1), '--json', '-'], ctx, env, 'Codex');
  const output = await open(path.join(result, 'message'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);

  try {
    if (!(await output.stat()).isFile()) throw new Error('Codex 결과 파일을 읽을 수 없습니다.');
    const buffer = Buffer.alloc(maxOutput);
    const { bytesRead } = await output.read(buffer, 0, buffer.length);
    return buffer.subarray(0, bytesRead).toString('utf8') || updates;
  } finally {
    await output.close();
  }

}

async function runClaude(ctx: IsolatedRun, binary: string, apiKey: string): Promise<string> {
  const executable = await realpath(binary);
  const fd = await open(executable, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const header = Buffer.alloc(4);
    if (!(await fd.stat()).isFile() || (await fd.read(header)).bytesRead !== 4 ||
        !header.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) {
      throw new Error('공식 Claude Code Linux 실행 파일을 지정해 주세요.');
    }
  } finally {
    await fd.close();
  }

  const args = [
    '--unshare-user', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--new-session', '--die-with-parent',
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib',
    '--symlink', 'usr/lib64', '/lib64', '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
    '--ro-bind', '/etc/resolv.conf', '/etc/resolv.conf', '--ro-bind', '/etc/ssl/certs', '/etc/ssl/certs',
    '--ro-bind-try', '/etc/ld.so.cache', '/etc/ld.so.cache',
    '--bind', ctx.checkout, '/work', '--ro-bind', path.join(ctx.checkout, '.git'), '/work/.git',
    '--ro-bind', executable, '/agent/claude', '--chdir', '/work',
    '/agent/claude', '--bare', '--restricted', '--print', '--verbose', '--output-format', 'stream-json',
    '--include-partial-messages', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--setting-sources', '', '--settings', JSON.stringify({
      permissions: {
        blockReadsOutsideWorkingDirectories: true,
        deny: ['Read(//proc/**)', 'Read(//dev/**)', 'Read(//tmp/**)'],
      },
    }),
    '--tools', 'Read,Glob,Grep,Edit,Write',
    '--permission-mode', 'acceptEdits', '--allowedTools', 'Read,Glob,Grep,Edit,Write',
  ];
  return runJson('/usr/bin/bwrap', args, ctx, {
    PATH: '/usr/bin:/bin', HOME: '/tmp', TMPDIR: '/tmp', ANTHROPIC_API_KEY: apiKey,
  }, 'Claude Code');
}

async function runJson(
  command: string, args: string[], ctx: IsolatedRun, env: NodeJS.ProcessEnv, tool: WorkspaceTool,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: ctx.checkout, env, stdio: ['pipe', 'pipe', 'ignore'], timeout: 15 * 60_000, killSignal: 'SIGKILL',
    });
    let text = '';
    let finalText: string | undefined;
    let failed = false;
    let bytes = 0;
    child.stdin.on('error', () => {});
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 16 * 1024 * 1024) {
        failed = true;
        child.kill('SIGKILL');
      }
    });
    const events = createInterface({ input: child.stdout });
    events.on('line', (line) => {
      if (!line.startsWith('{') || line.length > 1024 * 1024) return;
      try {
        const event = JSON.parse(line);
        if (event.type === 'turn.failed' || event.type === 'result' && event.is_error) failed = true;
        if (event.type === 'result' && !event.is_error && typeof event.result === 'string') finalText = event.result;
        const delta = event.type === 'stream_event' && event.event?.type === 'content_block_delta' ? event.event.delta?.text : undefined;
        if (typeof delta === 'string') {
          text = (text + delta).slice(0, maxOutput);
          ctx.onUpdate?.(text);
        }
        const message = event.type === 'item.completed' && event.item?.type === 'agent_message' ? event.item.text : undefined;
        if (typeof message === 'string') {
          text = [text, message].filter(Boolean).join('\n\n').slice(0, maxOutput);
          ctx.onUpdate?.(text);
        }
      } catch {
        // Ignore malformed lines instead of exposing raw tool output.
      }
    });
    child.on('error', () => reject(new Error(`${tool} 실행 환경을 시작하지 못했습니다.`)));
    child.on('close', (code, signal) => {
      if (code === 0 && !failed) resolve((finalText ?? text).slice(0, maxOutput));
      else if (signal === 'SIGKILL' && !failed) reject(new Error(`${tool} 실행 시간이 초과되었습니다.`));
      else reject(new Error(`${tool} 실행에 실패했습니다. 인증 또는 격리 환경을 확인해 주세요.`));
    });
    child.stdin.end(ctx.prompt);
  });
}

function runCodexConversation(ctx: IsolatedRun, env: NodeJS.ProcessEnv, policy: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(codex, [...policy, 'app-server', '--strict-config', '--listen', 'stdio://'], {
      cwd: ctx.checkout, env, stdio: ['pipe', 'pipe', 'ignore'], timeout: 15 * 60_000, killSignal: 'SIGKILL',
    });
    let failure: Error | undefined;
    let completed = false;
    let threadId: string | undefined;
    let bytes = 0;
    let stopTimer: ReturnType<typeof setTimeout> | undefined;
    const messages = new Map<string, string>();
    const combined = () => [...messages.values()].join('\n\n').slice(0, maxOutput);
    const finish = (error?: Error) => {
      failure ??= error;
      if (!child.stdin.destroyed) child.stdin.end();
      if (!stopTimer) {
        stopTimer = setTimeout(() => child.kill('SIGKILL'), 5000);
        stopTimer.unref();
      }
    };
    const send = (frame: Record<string, unknown>) => {
      if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.write(JSON.stringify(frame) + '\n');
    };
    child.stdin.on('error', () => finish(new Error('Codex 입력 연결이 종료되었습니다.')));
    child.stdout.on('data', (data: Buffer) => {
      bytes += data.length;
      if (bytes > 16 * 1024 * 1024) finish(new Error('Codex 출력 제한을 초과했습니다.'));
    });
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      if (completed || failure || line.length > 1024 * 1024) return;
      try {
        const event = JSON.parse(line);
        if (event.method && event.id !== undefined) {
          send({ id: event.id, error: { code: -32601, message: 'This workspace does not accept approval requests.' } });
        } else if (event.error && event.id !== undefined) {
          finish(new Error('Codex 세션을 시작하지 못했습니다. 홈서버 인증과 권한 설정을 확인해 주세요.'));
        } else if (event.id === 1) {
          send({ method: 'initialized', params: {} });
          send({ id: 2, method: 'thread/start', params: {
            cwd: ctx.checkout, ephemeral: true, permissions: 'devatlas', approvalPolicy: 'never', serviceName: 'devatlas',
          } });
        } else if (event.id === 2) {
          const profile = event.result?.activePermissionProfile?.id;
          const id = event.result?.thread?.id;
          if (profile !== 'devatlas' || event.result?.approvalPolicy !== 'never' || typeof id !== 'string') {
            finish(new Error('Codex 작업에 요청한 격리 권한을 적용하지 못했습니다.'));
            return;
          }
          threadId = id;
          send({ id: 3, method: 'turn/start', params: {
            threadId, input: [{ type: 'text', text: ctx.prompt, text_elements: [] }],
          } });
        } else if (threadId && event.params?.threadId === threadId) {
          if (event.method === 'item/agentMessage/delta' && typeof event.params.delta === 'string' && typeof event.params.itemId === 'string') {
            const id = event.params.itemId;
            messages.set(id, ((messages.get(id) ?? '') + event.params.delta).slice(0, maxOutput));
            ctx.onUpdate?.(combined());
          } else if (event.method === 'item/completed' && event.params.item?.type === 'agentMessage' && typeof event.params.item.text === 'string') {
            const { id, text } = event.params.item;
            messages.set(id, text.slice(0, maxOutput));
            ctx.onUpdate?.(combined());
          } else if (event.method === 'turn/completed') {
            completed = event.params.turn?.status === 'completed';
            finish(completed ? undefined : new Error('Codex 작업을 완료하지 못했습니다.'));
          }
        }
      } catch {
        // Ignore malformed frames, which can't advance the protocol.
      }
    });
    child.on('error', () => reject(new Error('Codex 실행 환경을 시작하지 못했습니다.')));
    child.on('close', () => {
      clearTimeout(stopTimer);
      if (failure) reject(failure);
      else if (completed) resolve(combined());
      else reject(new Error('Codex 작업이 중단되었거나 실행 시간을 초과했습니다.'));
    });
    send({ id: 1, method: 'initialize', params: {
      clientInfo: { name: 'devatlas', title: 'DevAtlas', version: '0.1.0' }, capabilities: { experimentalApi: true },
    } });
  });
}
