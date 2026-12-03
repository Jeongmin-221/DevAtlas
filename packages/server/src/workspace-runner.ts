import { execFile, spawn } from 'node:child_process';
import { access, copyFile, open, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { constants, existsSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { SUPPORTED_ORCHESTRATION_MODELS } from '@devatlas/shared';

export const WORKSPACE_JOB_TYPE = 'workspace.codex';
const maxOutput = 256 * 1024;
const maxIntegratedPatch = 512 * 1024;
const OFFICIAL_CODEX_BIN = '/usr/local/bin/codex';
const OFFICIAL_CLAUDE_BIN = '/home/jeongmin/.local/bin/claude';
const OFFICIAL_AGY_BIN = '/home/jeongmin/.local/bin/agy';
const git = '/usr/bin/git';
const exec = promisify(execFile);

export class QuotaExceededError extends Error {
  constructor(
    public readonly tool: WorkspaceTool,
    message?: string,
  ) {
    super(message || `${tool} 구독 사용량 한도에 도달하여 작업을 즉시 중단했습니다.`);
    this.name = 'QuotaExceededError';
  }
}

export class RunCancelledError extends Error {
  constructor(message = '사용자가 작업을 중단했습니다.') {
    super(message);
    this.name = 'RunCancelledError';
  }
}

export function detectQuotaExceeded(text: string): boolean {
  if (!text) return false;
  return /\b(429|rate[_\s-]?limit|usage[_\s-]?limit|quota[_\s-]?exceeded|limit\s+reached|too\s+many\s+requests|out\s+of\s+credits|insufficient[_\s-]?quota|daily\s+limit|weekly\s+limit|usage\s+cap)\b/i.test(text);
}

export function sanitizeSensitiveOutput(text: string): string {
  if (!text) return '';
  return text
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1<REDACTED>')
    .replace(/\b(sk-(?:ant-|proj-)?[A-Za-z0-9_-]{12,})\b/g, '<REDACTED_KEY>')
    .replace(/\b(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g, '<REDACTED_JWT>')
    .replace(/((?:access|refresh|oauth|execution)[_\s-]?token["'\s:=]+)[^\s"',;}{]+/gi, '$1<REDACTED>');
}

export function assertSupportedModel(tool: WorkspaceTool, model?: string): string | undefined {
  if (!model) return undefined;
  const supported = SUPPORTED_ORCHESTRATION_MODELS[tool] ?? [];
  if (!supported.some((m) => m.id === model)) {
    throw new Error(`지정 모델 '${model}'은 ${tool} CLI에서 지원되지 않습니다. 임의 모델로 대체하지 않고 중단합니다.`);
  }
  return model;
}

export interface WorkspaceResult {
  summary: string;
  patch: string;
  baseCommit: string;
  patchTruncated: boolean;
  cliSessionId?: string | null;
}

export type WorkspaceTool = 'Codex' | 'Claude Code' | 'Antigravity';
export interface WorkspaceTurnInput {
  tool: WorkspaceTool;
  model?: string;
  readOnly?: boolean;
  previous?: WorkspaceResult;
  resumeSessionId?: string | null;
  signal?: AbortSignal;
  onUpdate?: (text: string) => void;
}

export interface IntegrationPatchInput {
  taskKey: string;
  title: string;
  patch: string;
}

export interface VerifyPatchesInput {
  root: string;
  baseCommit?: string | null;
  patches: IntegrationPatchInput[];
  verifyCommand?: string | null;
}

export interface VerifyPatchesResult {
  baseCommit: string;
  integratedPatch: string;
  patchTruncated: boolean;
  hasChanges: boolean;
  verifyOk: boolean;
  verifyOutput: string;
}

export interface CommitPatchInput {
  root: string;
  baseCommit?: string | null;
  branchName: string;
  commitMessage: string;
  patch: string;
}

export interface CommitPatchResult {
  baseCommit: string;
  branchName: string;
  commitSha: string;
}

export interface IntegrationCommitInput {
  root: string;
  baseCommit?: string | null;
  branchName: string;
  commitMessage: string;
  patches: IntegrationPatchInput[];
  verifyCommand?: string | null;
}

export interface IntegrationCommitResult {
  baseCommit: string;
  branchName: string | null;
  commitSha: string | null;
  integratedPatch: string;
  patchTruncated: boolean;
  hasChanges: boolean;
  verifyOk: boolean;
  verifyOutput: string;
}

export interface WorkspaceRunner {
  roots: ReadonlySet<string>;
  tools?: readonly WorkspaceTool[];
  run(root: string, prompt: string, turn?: WorkspaceTurnInput): Promise<WorkspaceResult>;
  verifyPatches?(input: VerifyPatchesInput): Promise<VerifyPatchesResult>;
  commitPatch?(input: CommitPatchInput): Promise<CommitPatchResult>;
  integrateAndCommit?(input: IntegrationCommitInput): Promise<IntegrationCommitResult>;
}

export function workspaceRunnerFromEnv(env: NodeJS.ProcessEnv = process.env): WorkspaceRunner | null {
  const roots = new Set((env.DEVATLAS_WORKSPACE_PROJECTS ?? '').split(path.delimiter).filter(path.isAbsolute));
  if (!roots.size || ![git, '/usr/bin/bwrap'].every(existsSync)) return null;

  // 공식 미수정 CLI 바이너리만 허용
  const codexBin = OFFICIAL_CODEX_BIN;
  const claudeBin = OFFICIAL_CLAUDE_BIN;
  const agyBin = OFFICIAL_AGY_BIN;

  // 1. Codex (ChatGPT 구독 OAuth 전용 — API 키 과금 차단)
  let codexHome: string | undefined;
  const authHome = env.DEVATLAS_WORKSPACE_CODEX_HOME;
  if (authHome && path.isAbsolute(authHome) && existsSync(codexBin)) {
    try {
      const dir = statSync(authHome);
      const authPath = path.join(authHome, 'auth.json');
      const auth = statSync(authPath);
      if (dir.isDirectory() && dir.uid === process.getuid?.() && !(dir.mode & 0o077) &&
          !existsSync(path.join(authHome, 'config.toml')) &&
          auth.isFile() && auth.uid === dir.uid && !(auth.mode & 0o077)) {
        const parsed = JSON.parse(readFileSync(authPath, 'utf8')) as { OPENAI_API_KEY?: unknown; auth_mode?: unknown };
        if (!parsed.OPENAI_API_KEY && (!parsed.auth_mode || parsed.auth_mode === 'chatgpt')) {
          codexHome = authHome;
        }
      }
    } catch {
      // A missing or invalid credential leaves this provider disabled.
    }
  }

  // 2. Claude Code (공식 CLI 구독 로그인 전용 — ANTHROPIC_API_KEY 종량제 과금 절대 금지, 미연결 시 비활성화)
  let claudeConfig: { bin: string; configDir: string } | undefined;
  if (existsSync(claudeBin)) {
    const claudeHome = env.DEVATLAS_WORKSPACE_CLAUDE_HOME?.trim();
    if (claudeHome && path.isAbsolute(claudeHome)) {
      try {
        const dir = statSync(claudeHome);
        const hasCred =
          existsSync(path.join(claudeHome, '.credentials.json')) ||
          existsSync(path.join(claudeHome, '.claude.json'));
        if (dir.isDirectory() && dir.uid === process.getuid?.() && !(dir.mode & 0o077) && hasCred) {
          claudeConfig = { bin: claudeBin, configDir: claudeHome };
        }
      } catch {
        // Missing Claude subscription credentials leave Claude Code disabled.
      }
    }
  }

  // 3. Antigravity (공식 agy CLI Google 구독 OAuth 전용 — 전용 0700 격리 폴더만 허용, 일반 홈 폴더 금지)
  let agyConfig: { bin: string; homeDir: string } | undefined;
  if (existsSync(agyBin)) {
    const agyHome = env.DEVATLAS_WORKSPACE_ANTIGRAVITY_HOME?.trim();
    if (agyHome && path.isAbsolute(agyHome)) {
      try {
        const homeStat = statSync(agyHome);
        const tokenPath = path.join(agyHome, '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
        const tokenStat = statSync(tokenPath);
        if (
          homeStat.isDirectory() &&
          homeStat.uid === process.getuid?.() &&
          !(homeStat.mode & 0o077) &&
          !existsSync(path.join(agyHome, '.ssh')) &&
          !existsSync(path.join(agyHome, '.codex')) &&
          tokenStat.isFile() &&
          tokenStat.uid === homeStat.uid &&
          !(tokenStat.mode & 0o077)
        ) {
          agyConfig = { bin: agyBin, homeDir: agyHome };
        }
      } catch {
        // Missing or unisolated Antigravity OAuth login leaves Antigravity disabled.
      }
    }
  }

  const tools: WorkspaceTool[] = [];
  if (codexHome) tools.push('Codex');
  if (claudeConfig) tools.push('Claude Code');
  if (agyConfig) tools.push('Antigravity');
  return {
    roots, tools,
    run(root, prompt, turn) {
      const tool: WorkspaceTool = turn?.tool ?? 'Codex';
      assertSupportedModel(tool, turn?.model);
      if (tool === 'Codex' && codexHome) {
        return runIsolated(root, prompt, turn, (ctx) => runCodex(ctx, codexHome, codexBin));
      }
      if (tool === 'Claude Code' && claudeConfig) {
        return runIsolated(root, prompt, turn, (ctx) => runClaudeCode(ctx, claudeConfig!));
      }
      if (tool === 'Antigravity' && agyConfig) {
        return runIsolated(root, prompt, turn, (ctx) => runAntigravity(ctx, agyConfig!));
      }
      throw new Error(`선택한 도구(${tool})가 홈서버에서 연결되지 않았습니다. 임의 도구로 대체하지 않습니다.`);
    },
    verifyPatches(input) {
      return verifyPatchesInIsolation(input);
    },
    commitPatch(input) {
      return commitIntegratedPatchToBranch(input);
    },
    integrateAndCommit(input) {
      return integratePatchesToBranch(input);
    },
  };
}

interface IsolatedRun {
  root: string;
  temp: string;
  checkout: string;
  prompt: string;
  model?: string;
  readOnly?: boolean;
  resumeSessionId?: string | null;
  signal?: AbortSignal;
  onUpdate?: (text: string) => void;
}

type IsolatedRunOutput = string | { summary: string; cliSessionId?: string | null };

async function runIsolated(
  root: string, prompt: string, turn: WorkspaceTurnInput | undefined,
  run: (ctx: IsolatedRun) => Promise<IsolatedRunOutput>,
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

    if (turn?.signal?.aborted) throw new RunCancelledError();

    const rawOutput = await run({
      root,
      temp,
      checkout,
      prompt,
      model: turn?.model,
      readOnly: turn?.readOnly,
      resumeSessionId: turn?.resumeSessionId,
      signal: turn?.signal,
      onUpdate: turn?.onUpdate,
    });
    const summary = typeof rawOutput === 'string' ? rawOutput : rawOutput.summary;
    const cliSessionId = typeof rawOutput === 'string' ? null : (rawOutput.cliSessionId ?? null);
    let patch = '';
    let patchTruncated = false;
    if (!turn?.readOnly) {
      try {
        await gitCommand(['add', '-A', '--', '.'], checkout);
        patch = (await gitCommand(['diff', '--cached', '--no-ext-diff', '--no-textconv', '--binary', 'HEAD', '--'], checkout)).stdout;
      } catch {
        patchTruncated = true;
      }
    }
    return { summary, patch, baseCommit, patchTruncated, ...(cliSessionId ? { cliSessionId } : {}) };
  } catch (error) {
    if (error instanceof QuotaExceededError || error instanceof RunCancelledError) throw error;
    if (error instanceof Error && 'code' in error) throw new Error('도구 결과를 읽거나 작업 복사본을 준비하지 못했습니다.');
    throw error;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}


async function runCodex(
  ctx: IsolatedRun,
  authHome: string,
  codexBin = OFFICIAL_CODEX_BIN,
): Promise<{ summary: string; cliSessionId: string | null }> {
  const { temp, checkout, root } = ctx;
  const runtime = path.join(temp, 'runtime');
  await mkdir(runtime, { mode: 0o700 });

  // CODEX_HOME이 읽기 전용(ProtectHome=read-only 등)인 환경에서도 안전하게 실행되도록
  // 쓰기 가능 여부를 확인하고, 읽기 전용이면 temp 내 격리 codex-home으로 auth.json만 복사한다.
  let effectiveCodexHome = authHome;
  let codexHomeWritable = false;
  try {
    await access(authHome, constants.W_OK);
    codexHomeWritable = true;
  } catch {
    const tempCodexHome = path.join(temp, 'codex-home');
    await mkdir(tempCodexHome, { mode: 0o700 });
    await copyFile(path.join(authHome, 'auth.json'), path.join(tempCodexHome, 'auth.json'));
    effectiveCodexHome = tempCodexHome;
  }

  const env = {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    HOME: temp,
    CODEX_HOME: effectiveCodexHome,
    XDG_RUNTIME_DIR: runtime,
  };
  const permissions = ctx.readOnly
    ? `{":minimal"="read",${JSON.stringify(checkout)}="read",${JSON.stringify(path.join(checkout, '.git'))}="read"}`
    : `{":minimal"="read",${JSON.stringify(checkout)}="write",${JSON.stringify(path.join(checkout, '.git'))}="read"}`;
  const policy = [
    '--ask-for-approval', 'never',
    ...(ctx.model ? ['-c', `model=${JSON.stringify(ctx.model)}`] : []),
    '-c', 'default_permissions="devatlas"',
    '-c', `permissions.devatlas.filesystem=${permissions}`,
    '-c', 'permissions.devatlas.network.enabled=false',
    '-c', `projects={${JSON.stringify(checkout)}={trust_level="untrusted"}}`,
    '-c', 'web_search="disabled"',
    '-c', 'features.apps=false',
  ];
  try {
    await exec(codexBin, [...policy, 'sandbox', '-P', 'devatlas', '--', '/bin/sh', '-eu', '-c',
      ctx.readOnly
        ? 'test ! -w .git/config; test ! -r "$1"; test ! -r "$2"; test ! -e "$3"; test ! -r "$4"'
        : 'test -w .; test ! -w .git/config; test ! -r "$1"; test ! -r "$2"; test ! -e "$3"; test ! -r "$4"',
      'workspace-sandbox-check',
      path.join(authHome, 'auth.json'),
      path.join(effectiveCodexHome, 'auth.json'),
      root,
      `/proc/${process.pid}/environ`,
    ], { cwd: checkout, env, timeout: 15_000, maxBuffer: maxOutput });
  } catch {
    throw new Error('Codex 샌드박스 격리 검사를 통과하지 못했습니다.');
  }
  const validResumeId =
    codexHomeWritable &&
    typeof ctx.resumeSessionId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ctx.resumeSessionId.trim())
      ? ctx.resumeSessionId.trim()
      : null;

  if (ctx.onUpdate) {
    return runCodexConversation(ctx, env, policy, codexBin, codexHomeWritable ? validResumeId : null, codexHomeWritable);
  }
  const result = path.join(temp, 'result');
  await mkdir(result, { mode: 0o700 });
  const baseExecArgs = validResumeId
    ? [...policy, 'exec', 'resume', '--strict-config', '--ignore-user-config', '--ignore-rules', '--json', '-o', path.join(result, 'message'), validResumeId, '-']
    : [...policy, 'exec', '--strict-config', ...(codexHomeWritable ? [] : ['--ephemeral']), '--ignore-user-config', '--ignore-rules', '--json', '-o', path.join(result, 'message'), '-'];

  let runOut: { summary: string; cliSessionId: string | null };
  try {
    runOut = await runJson(codexBin, baseExecArgs, ctx, env, 'Codex');
  } catch (err) {
    if (validResumeId && !(err instanceof QuotaExceededError) && !(err instanceof RunCancelledError)) {
      const freshArgs = [
        ...policy, 'exec', '--strict-config', '--ignore-user-config', '--ignore-rules', '--json',
        '-o', path.join(result, 'message'), '-',
      ];
      runOut = await runJson(codexBin, freshArgs, ctx, env, 'Codex');
    } else {
      throw err;
    }
  }
  const output = await open(path.join(result, 'message'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);

  try {
    if (!(await output.stat()).isFile()) throw new Error('Codex 결과 파일을 읽을 수 없습니다.');
    const buffer = Buffer.alloc(maxOutput);
    const { bytesRead } = await output.read(buffer, 0, buffer.length);
    return {
      summary: buffer.subarray(0, bytesRead).toString('utf8') || runOut.summary,
      cliSessionId: codexHomeWritable ? (runOut.cliSessionId ?? validResumeId) : null,
    };
  } finally {
    await output.close();
  }
}

async function runJson(
  command: string, args: string[], ctx: IsolatedRun, env: NodeJS.ProcessEnv, tool: WorkspaceTool,
): Promise<{ summary: string; cliSessionId: string | null }> {
  return new Promise((resolve, reject) => {
    if (ctx.signal?.aborted) {
      reject(new RunCancelledError());
      return;
    }
    const child = spawn(command, args, {
      cwd: ctx.checkout, env, stdio: ['pipe', 'pipe', 'pipe'], timeout: 15 * 60_000, killSignal: 'SIGKILL',
    });
    let text = '';
    let cliSessionId: string | null = null;
    let stderrText = '';
    let failed = false;
    let failureDetail = '';
    let cancelled = false;
    let bytes = 0;

    const onAbort = () => {
      cancelled = true;
      child.kill('SIGKILL');
    };
    ctx.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdin.on('error', () => {});
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrText.length < 4096) stderrText += chunk.toString('utf8');
    });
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
        if (event.type === 'thread.started' && typeof event.thread_id === 'string' && event.thread_id.trim()) {
          cliSessionId = event.thread_id.trim();
        }
        if (event.type === 'turn.failed' || event.type === 'error') {
          failed = true;
          const msg = event.error?.message ?? event.message;
          if (typeof msg === 'string' && msg.trim()) failureDetail = msg.trim();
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
    child.on('error', () => {
      ctx.signal?.removeEventListener('abort', onAbort);
      reject(new Error(`${tool} 실행 환경을 시작하지 못했습니다.`));
    });
    child.on('close', (code, signal) => {
      ctx.signal?.removeEventListener('abort', onAbort);
      if (cancelled) {
        reject(new RunCancelledError());
        return;
      }
      if (code === 0 && !failed) {
        resolve({ summary: text, cliSessionId });
        return;
      }
      const diag = sanitizeSensitiveOutput(`${failureDetail} ${stderrText}`.trim());
      if (detectQuotaExceeded(diag)) {
        reject(new QuotaExceededError(tool));
      } else if (signal === 'SIGKILL' && !failed) {
        reject(new Error(`${tool} 실행 시간이 초과되었습니다.`));
      } else if (/model.*not\s+(?:found|supported|available)|unknown\s+model|invalid\s+model/i.test(diag)) {
        reject(new Error(`${tool} 지정 모델(${ctx.model ?? '기본'})을 사용할 수 없습니다. 임의 모델로 대체하지 않습니다.`));
      } else {
        const hint = diag.slice(0, 180);
        reject(new Error(hint ? `${tool} 실행 실패: ${hint}` : `${tool} 실행에 실패했습니다. 인증 또는 격리 환경을 확인해 주세요.`));
      }
    });
    child.stdin.end(ctx.prompt);
  });
}

function runCodexConversation(
  ctx: IsolatedRun,
  env: NodeJS.ProcessEnv,
  policy: string[],
  codexBin = OFFICIAL_CODEX_BIN,
  resumeThreadId: string | null = null,
  persistThread = false,
): Promise<{ summary: string; cliSessionId: string | null }> {
  return new Promise((resolve, reject) => {
    if (ctx.signal?.aborted) {
      reject(new RunCancelledError());
      return;
    }
    const child = spawn(codexBin, [...policy, 'app-server', '--strict-config', '--listen', 'stdio://'], {
      cwd: ctx.checkout, env, stdio: ['pipe', 'pipe', 'ignore'], timeout: 15 * 60_000, killSignal: 'SIGKILL',
    });
    let failure: Error | undefined;
    let completed = false;
    let cancelled = false;
    let threadId: string | undefined;
    let triedResume = false;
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
    const onAbort = () => {
      cancelled = true;
      failure ??= new RunCancelledError();
      child.kill('SIGKILL');
    };
    ctx.signal?.addEventListener('abort', onAbort, { once: true });
    const send = (frame: Record<string, unknown>) => {
      if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.write(JSON.stringify(frame) + '\n');
    };
    const startFreshThread = () => {
      send({ id: 2, method: 'thread/start', params: {
        cwd: ctx.checkout, ephemeral: !persistThread, permissions: 'devatlas', approvalPolicy: 'never', serviceName: 'devatlas',
      } });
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
          if (event.id === 2 && triedResume) {
            triedResume = false;
            startFreshThread();
            return;
          }
          finish(new Error('Codex 세션을 시작하지 못했습니다. 홈서버 인증과 권한 설정을 확인해 주세요.'));
        } else if (event.id === 1) {
          send({ method: 'initialized', params: {} });
          if (resumeThreadId) {
            triedResume = true;
            send({ id: 2, method: 'thread/resume', params: {
              threadId: resumeThreadId, cwd: ctx.checkout, permissions: 'devatlas', approvalPolicy: 'never',
            } });
          } else {
            startFreshThread();
          }
        } else if (event.id === 2) {
          const profile = event.result?.activePermissionProfile?.id;
          const id = event.result?.thread?.id;
          if (profile !== 'devatlas' || event.result?.approvalPolicy !== 'never' || typeof id !== 'string') {
            if (triedResume) {
              triedResume = false;
              startFreshThread();
              return;
            }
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
    child.on('error', () => {
      ctx.signal?.removeEventListener('abort', onAbort);
      reject(new Error('Codex 실행 환경을 시작하지 못했습니다.'));
    });
    child.on('close', () => {
      ctx.signal?.removeEventListener('abort', onAbort);
      clearTimeout(stopTimer);
      if (cancelled) reject(new RunCancelledError());
      else if (failure) reject(failure);
      else if (completed) resolve({ summary: combined(), cliSessionId: persistThread ? (threadId ?? null) : null });
      else reject(new Error('Codex 작업이 중단되었거나 실행 시간을 초과했습니다.'));
    });
    send({ id: 1, method: 'initialize', params: {
      clientInfo: { name: 'devatlas', title: 'DevAtlas', version: '0.1.0' }, capabilities: { experimentalApi: true },
    } });
  });
}

async function runClaudeCode(
  ctx: IsolatedRun,
  cfg: { bin: string; configDir: string },
): Promise<{ summary: string; cliSessionId: string | null }> {
  const { temp, checkout } = ctx;
  const runtime = path.join(temp, 'runtime');
  await mkdir(runtime, { mode: 0o700 });
  // 구독 로그인 전용: ANTHROPIC_API_KEY 등 종량제 API 키를 일절 전달하지 않음
  const env: NodeJS.ProcessEnv = {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    HOME: temp,
    XDG_RUNTIME_DIR: runtime,
    CLAUDE_CONFIG_DIR: cfg.configDir,
  };
  const validResumeId =
    typeof ctx.resumeSessionId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ctx.resumeSessionId.trim())
      ? ctx.resumeSessionId.trim()
      : null;

  return new Promise((resolve, reject) => {
    if (ctx.signal?.aborted) {
      reject(new RunCancelledError());
      return;
    }
    const args = [
      '-p',
      ...(validResumeId ? ['--resume', validResumeId] : []),
      ...(ctx.model ? ['--model', ctx.model] : []),
      '--output-format', 'stream-json',
      '--verbose',
      '--permission-mode', ctx.readOnly ? 'plan' : 'acceptEdits',
    ];
    const child = spawn(cfg.bin, args, {
      cwd: checkout,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 15 * 60_000,
      killSignal: 'SIGKILL',
    });
    let text = '';
    let resultText = '';
    let cliSessionId: string | null = validResumeId;
    let stderrText = '';
    let failed = false;
    let cancelled = false;
    let bytes = 0;

    const onAbort = () => {
      cancelled = true;
      child.kill('SIGKILL');
    };
    ctx.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdin.on('error', () => {});
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrText.length < 4096) stderrText += chunk.toString('utf8');
    });
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 16 * 1024 * 1024) {
        failed = true;
        child.kill('SIGKILL');
      }
    });

    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      if (!line.startsWith('{') || line.length > 1024 * 1024) return;
      try {
        const event = JSON.parse(line) as Record<string, unknown>;
        if (typeof event.session_id === 'string' && event.session_id.trim()) {
          cliSessionId = event.session_id.trim();
        }
        if (event.type === 'assistant' && event.message && typeof event.message === 'object') {
          const content = (event.message as { content?: unknown[] }).content;
          if (Array.isArray(content)) {
            const chunks = content
              .filter((b): b is { type: string; text?: string } => typeof b === 'object' && b !== null)
              .filter((b) => b.type === 'text' && typeof b.text === 'string')
              .map((b) => b.text as string);
            if (chunks.length) {
              text = [text, chunks.join('\n')].filter(Boolean).join('\n\n').slice(0, maxOutput);
              ctx.onUpdate?.(text);
            }
          }
        } else if (event.type === 'result') {
          if (event.is_error === true) failed = true;
          if (typeof event.result === 'string' && event.result.trim()) {
            resultText = event.result.slice(0, maxOutput);
            ctx.onUpdate?.(resultText);
          }
        }
      } catch {
        // Ignore non-JSON lines.
      }
    });

    child.on('error', () => {
      ctx.signal?.removeEventListener('abort', onAbort);
      reject(new Error('Claude Code 실행 환경을 시작하지 못했습니다.'));
    });
    child.on('close', (code, signal) => {
      ctx.signal?.removeEventListener('abort', onAbort);
      if (cancelled) {
        reject(new RunCancelledError());
        return;
      }
      if (code === 0 && !failed) {
        resolve({ summary: resultText || text, cliSessionId });
        return;
      }
      const diag = sanitizeSensitiveOutput(`${resultText} ${stderrText}`.trim());
      if (detectQuotaExceeded(diag)) {
        reject(new QuotaExceededError('Claude Code'));
      } else if (signal === 'SIGKILL' && !failed) {
        reject(new Error('Claude Code 실행 시간이 초과되었습니다.'));
      } else if (/model.*not\s+(?:found|supported|available)|unknown\s+model|invalid\s+model/i.test(diag)) {
        reject(new Error(`Claude Code 지정 모델(${ctx.model ?? '기본'})을 사용할 수 없습니다. 임의 모델로 대체하지 않습니다.`));
      } else {
        const hint = diag.slice(0, 180);
        reject(new Error(hint ? `Claude Code 실행 실패: ${hint}` : 'Claude Code 실행에 실패했습니다. 인증 상태를 확인해 주세요.'));
      }
    });

    child.stdin.end(ctx.prompt);
  });
}

async function runAntigravity(
  ctx: IsolatedRun,
  cfg: { bin: string; homeDir: string },
): Promise<{ summary: string; cliSessionId: string | null }> {
  const { temp, checkout } = ctx;
  const runtime = path.join(temp, 'runtime');
  await mkdir(runtime, { mode: 0o700 });
  // 공식 agy CLI 구독 로그인 전용: GEMINI_API_KEY / GOOGLE_API_KEY 등 API 키를 일절 전달하지 않음
  // 격리된 0700 HOME 디렉터리만 전달하여 다른 인증 파일(~/.codex, ~/.ssh 등) 접근 차단
  const env: NodeJS.ProcessEnv = {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    HOME: cfg.homeDir,
    XDG_RUNTIME_DIR: runtime,
  };
  const validResumeId =
    typeof ctx.resumeSessionId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ctx.resumeSessionId.trim())
      ? ctx.resumeSessionId.trim()
      : null;

  return new Promise((resolve, reject) => {
    if (ctx.signal?.aborted) {
      reject(new RunCancelledError());
      return;
    }
    const args = [
      ...(validResumeId ? ['--resume', validResumeId] : []),
      ...(ctx.model ? ['--model', ctx.model] : []),
      '--output-format', 'json',
      '--mode', ctx.readOnly ? 'plan' : 'accept-edits',
      '--sandbox',
      '--disable-slash-commands',
      '-p',
      ctx.prompt,
    ];
    const child = spawn(cfg.bin, args, {
      cwd: checkout,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15 * 60_000,
      killSignal: 'SIGKILL',
    });

    let stdoutText = '';
    let stderrText = '';
    let failed = false;
    let cancelled = false;
    let bytes = 0;

    const onAbort = () => {
      cancelled = true;
      child.kill('SIGKILL');
    };
    ctx.signal?.addEventListener('abort', onAbort, { once: true });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrText.length < 4096) stderrText += chunk.toString('utf8');
    });
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 16 * 1024 * 1024) {
        failed = true;
        child.kill('SIGKILL');
        return;
      }
      if (stdoutText.length < maxOutput) {
        stdoutText = (stdoutText + chunk.toString('utf8')).slice(0, maxOutput);
      }
    });

    child.on('error', () => {
      ctx.signal?.removeEventListener('abort', onAbort);
      reject(new Error('Antigravity(agy) 실행 환경을 시작하지 못했습니다.'));
    });
    child.on('close', (code, signal) => {
      ctx.signal?.removeEventListener('abort', onAbort);
      if (cancelled) {
        reject(new RunCancelledError());
        return;
      }
      const trimmed = stdoutText.trim();
      let parsedJson: Record<string, unknown> | null = null;
      if (trimmed) {
        const lines = trimmed.split(/\r?\n/);
        for (let i = lines.length - 1; i >= 0; i -= 1) {
          const line = lines[i]?.trim();
          if (line?.startsWith('{') && line.endsWith('}')) {
            try {
              parsedJson = JSON.parse(line) as Record<string, unknown>;
              break;
            } catch {
              // keep scanning
            }
          }
        }
      }
      const jsonStatus = typeof parsedJson?.status === 'string' ? parsedJson.status.toUpperCase() : null;
      const jsonFailed = jsonStatus === 'ERROR' || jsonStatus === 'FAILED';

      if (code === 0 && !failed && !jsonFailed) {
        const responseText =
          typeof parsedJson?.response === 'string'
            ? parsedJson.response.trim()
            : typeof parsedJson?.result === 'string'
              ? parsedJson.result.trim()
              : trimmed;
        const conversationId =
          typeof parsedJson?.conversation_id === 'string' && parsedJson.conversation_id.trim()
            ? parsedJson.conversation_id.trim()
            : validResumeId;
        if (responseText) ctx.onUpdate?.(responseText);
        resolve({ summary: responseText, cliSessionId: conversationId });
        return;
      }
      const jsonError =
        typeof parsedJson?.error === 'string'
          ? parsedJson.error
          : typeof parsedJson?.message === 'string'
            ? parsedJson.message
            : '';
      const diag = sanitizeSensitiveOutput(`${jsonError} ${stderrText} ${trimmed.slice(0, 400)}`.trim());
      if (detectQuotaExceeded(diag)) {
        reject(new QuotaExceededError('Antigravity'));
      } else if (signal === 'SIGKILL' && !failed) {
        reject(new Error('Antigravity(agy) 실행 시간이 초과되었습니다.'));
      } else if (/model.*not\s+(?:found|supported|available)|unknown\s+model|invalid\s+model/i.test(diag)) {
        reject(new Error(`Antigravity 지정 모델(${ctx.model ?? '기본'})을 사용할 수 없습니다. 임의 모델로 대체하지 않습니다.`));
      } else {
        const hint = diag.slice(0, 180);
        reject(new Error(hint ? `Antigravity(agy) 실행 실패: ${hint}` : 'Antigravity(agy) 실행에 실패했습니다. 로그인 상태를 확인해 주세요.'));
      }
    });
  });
}

async function prepareTempCheckout(root: string, baseCommit?: string | null) {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'devatlas-orch-work-'));
  const checkout = path.join(temp, 'work');
  const gitEnv = {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    HOME: temp,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
  };
  const gitCmd = (args: string[], cwd = temp, maxBuffer = maxIntegratedPatch) =>
    exec(git, ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd,
      env: gitEnv,
      timeout: 60_000,
      maxBuffer,
    });

  const resolved = await realpath(root);
  const top = (await gitCmd(['rev-parse', '--show-toplevel'], resolved)).stdout.trim();
  if (resolved !== root || top !== root) {
    await rm(temp, { recursive: true, force: true });
    throw new Error('대상 프로젝트 Git 저장소 경로가 일치하지 않습니다.');
  }

  await gitCmd(['clone', '--no-local', '--depth=1', '--single-branch', '--no-tags', '--no-recurse-submodules', '--', root, checkout]);
  await gitCmd(['remote', 'remove', 'origin'], checkout);

  if (baseCommit && /^[0-9a-f]{40,64}$/.test(baseCommit)) {
    const currentHead = (await gitCmd(['rev-parse', 'HEAD'], checkout)).stdout.trim();
    if (currentHead !== baseCommit) {
      await gitCmd(['fetch', '--no-tags', '--depth=1', '--', root, baseCommit], checkout);
      await gitCmd(['checkout', '--detach', baseCommit], checkout);
    }
  }
  const resolvedBase = (await gitCmd(['rev-parse', 'HEAD'], checkout)).stdout.trim();
  return { temp, checkout, baseCommit: resolvedBase, gitCmd };
}

/**
 * 격리된 임시 클론에서 워커 패치를 통합하고 테스트 명령을 실행한다.
 * 대상 저장소에는 어떠한 커밋/브랜치 변경도 가하지 않는다 (최종 승인 전 단계).
 */
export async function verifyPatchesInIsolation(input: VerifyPatchesInput): Promise<VerifyPatchesResult> {
  const { temp, checkout, baseCommit, gitCmd } = await prepareTempCheckout(input.root, input.baseCommit);
  try {
    for (let i = 0; i < input.patches.length; i += 1) {
      const item = input.patches[i];
      if (!item || !item.patch.trim()) continue;
      const patchFile = path.join(temp, `worker-${i}.patch`);
      await writeFile(patchFile, item.patch, { mode: 0o600 });
      try {
        await gitCmd(['apply', '--3way', '--binary', '--', patchFile], checkout);
      } catch {
        try {
          await gitCmd(['apply', '--binary', '--', patchFile], checkout);
        } catch (err) {
          const detail = err instanceof Error && 'stderr' in err ? sanitizeSensitiveOutput(String((err as { stderr?: string }).stderr ?? '')).slice(0, 300) : '';
          throw new Error(`워커 [${item.taskKey}] (${item.title}) 패치 병합 중 충돌이 발생했습니다.${detail ? ` ${detail}` : ''}`);
        }
      }
    }

    let verifyOk = true;
    let verifyOutput = '';
    if (input.verifyCommand?.trim()) {
      try {
        const res = await exec('/bin/sh', ['-c', input.verifyCommand.trim()], {
          cwd: checkout,
          env: {
            PATH: '/usr/local/bin:/usr/bin:/bin',
            HOME: temp,
            CI: '1',
          },
          timeout: 3 * 60_000,
          maxBuffer: maxOutput,
        });
        verifyOutput = sanitizeSensitiveOutput([res.stdout, res.stderr].filter(Boolean).join('\n')).slice(0, 32_000);
      } catch (err) {
        verifyOk = false;
        const e = err as { stdout?: string; stderr?: string; message?: string };
        verifyOutput = sanitizeSensitiveOutput([e.stdout, e.stderr, e.message].filter(Boolean).join('\n')).slice(0, 32_000);
      }
    }

    await gitCmd(['add', '-A', '--', '.'], checkout);
    const statusOut = (await gitCmd(['status', '--porcelain'], checkout)).stdout.trim();
    if (!statusOut) {
      return {
        baseCommit,
        integratedPatch: '',
        patchTruncated: false,
        hasChanges: false,
        verifyOk,
        verifyOutput,
      };
    }

    let integratedPatch = '';
    let patchTruncated = false;
    try {
      integratedPatch = (
        await gitCmd(['diff', '--cached', '--no-ext-diff', '--no-textconv', '--binary', 'HEAD', '--'], checkout, maxIntegratedPatch)
      ).stdout;
    } catch {
      patchTruncated = true;
    }

    return {
      baseCommit,
      integratedPatch,
      patchTruncated,
      hasChanges: true,
      verifyOk,
      verifyOutput,
    };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/**
 * 사용자의 최종 커밋 승인 이후에만 호출된다.
 * 대상 저장소의 작업 트리를 건드리지 않고 새 로컬 브랜치(devatlas/orch-...)에만 커밋한다 (원격 Push 금지).
 */
export async function commitIntegratedPatchToBranch(input: CommitPatchInput): Promise<CommitPatchResult> {
  if (!/^devatlas\/(?:orch|sess)-[a-z0-9._-]+$/i.test(input.branchName)) {
    throw new Error('허용되지 않은 DevAtlas 작업 브랜치 이름입니다.');
  }
  if (!input.patch.trim()) {
    throw new Error('커밋할 변경 패치가 없습니다.');
  }
  const { temp, checkout, baseCommit, gitCmd } = await prepareTempCheckout(input.root, input.baseCommit);
  try {
    const patchFile = path.join(temp, 'integrated.patch');
    await writeFile(patchFile, input.patch, { mode: 0o600 });
    try {
      await gitCmd(['apply', '--3way', '--binary', '--', patchFile], checkout);
    } catch {
      await gitCmd(['apply', '--binary', '--', patchFile], checkout);
    }

    await gitCmd(['add', '-A', '--', '.'], checkout);
    await gitCmd(
      [
        '-c', 'user.name=DevAtlas Orchestrator',
        '-c', 'user.email=orchestrator@devatlas.local',
        'commit', '--no-verify', '-m', input.commitMessage,
      ],
      checkout,
    );
    const commitSha = (await gitCmd(['rev-parse', 'HEAD'], checkout)).stdout.trim();

    await gitCmd(
      ['fetch', '--no-tags', '--', checkout, `HEAD:refs/heads/${input.branchName}`],
      input.root,
    );

    return { baseCommit, branchName: input.branchName, commitSha };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/**
 * 하위 호환용: 패치 통합 + 검증 + 브랜치 커밋 일괄 수행 헬퍼
 */
export async function integratePatchesToBranch(input: IntegrationCommitInput): Promise<IntegrationCommitResult> {
  const verified = await verifyPatchesInIsolation({
    root: input.root,
    baseCommit: input.baseCommit,
    patches: input.patches,
    verifyCommand: input.verifyCommand,
  });
  if (!verified.hasChanges || verified.patchTruncated || !verified.integratedPatch.trim()) {
    return {
      baseCommit: verified.baseCommit,
      branchName: null,
      commitSha: null,
      integratedPatch: verified.integratedPatch,
      patchTruncated: verified.patchTruncated,
      hasChanges: verified.hasChanges,
      verifyOk: verified.verifyOk,
      verifyOutput: verified.verifyOutput,
    };
  }
  const committed = await commitIntegratedPatchToBranch({
    root: input.root,
    baseCommit: verified.baseCommit,
    branchName: input.branchName,
    commitMessage: input.commitMessage,
    patch: verified.integratedPatch,
  });
  return {
    baseCommit: committed.baseCommit,
    branchName: committed.branchName,
    commitSha: committed.commitSha,
    integratedPatch: verified.integratedPatch,
    patchTruncated: verified.patchTruncated,
    hasChanges: true,
    verifyOk: verified.verifyOk,
    verifyOutput: verified.verifyOutput,
  };
}
