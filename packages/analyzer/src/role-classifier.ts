import path from 'node:path';
import {
  CODE_ROLES,
  makeFileKey,
  pathRoleHint,
  type CodeFeatureSummary,
  type CodeFeatureTag,
  type CodeRole,
  type CodeRoleAssessment,
  type CodeRoleEvidence,
} from '@devatlas/shared';
import type { AnalyzedEdge, AnalyzedNode, ScannedFile } from './types.js';

/**
 * 정적 근거로 파일 역할(기술 축)과 서비스 기능(기능 축)을 정한다. LLM 호출 없음.
 * - 역할: 경로 · 이름 + AST 신호(JSX · 엔드포인트 · API 요청 · SQL/DB · 진입점 · 테스트) + import + 의존 관계(fan-in/out)
 * - 기능: 경로 · 이름 토큰을 묶고, 테스트 대상 · API 호출 관계로 넓힌다 (넓힌 것은 dependency로 표시)
 * - API 요청 ↔ 엔드포인트 연결은 문자열 경로 대조라 추론(heuristic) 관계로 남긴다.
 */

interface FileSignals {
  jsx: number;
  routes: string[];
  requests: string[];
  sqlStrings: number;
  dbCalls: number;
  testCalls: number;
  listen: boolean;
  renderRoot: boolean;
  argv: boolean;
  envReads: number;
  schemaDefs: number;
  shebang: boolean;
  pyMain: boolean;
}

const lib = (names: string[]) => (spec: string) => names.some((n) => spec === n || spec.startsWith(`${n}/`) || spec.startsWith(`${n}.`));
const isTestLib = lib(['vitest', 'jest', '@jest/globals', 'mocha', 'chai', '@testing-library', 'playwright', '@playwright/test', 'cypress', 'supertest', 'pytest', 'unittest', 'nose', 'hypothesis', 'node:test']);
const isUiLib = lib(['react', 'react-dom', 'vue', 'svelte', '@angular/core', 'solid-js', 'preact', 'next', '@tanstack/react-query', 'three', '@react-three/fiber', 'tkinter', 'PyQt5', 'PyQt6', 'streamlit']);
const isDbLib = lib(['better-sqlite3', 'sqlite3', 'sqlite', 'pg', 'mysql', 'mysql2', 'mongodb', 'mongoose', 'prisma', '@prisma/client', 'drizzle-orm', 'typeorm', 'sequelize', 'knex', 'redis', 'ioredis', '@supabase/supabase-js', 'firebase-admin', 'sqlalchemy', 'psycopg2', 'psycopg', 'pymongo', 'django.db', 'peewee', 'node:sqlite']);
const isStoreLib = lib(['zustand', 'redux', '@reduxjs/toolkit', 'jotai', 'pinia', 'mobx', 'recoil']);
const isServerLib = lib(['express', 'fastify', 'koa', 'hono', '@nestjs/core', 'flask', 'fastapi', 'django', 'aiohttp', 'starlette']);
const isCliLib = lib(['commander', 'yargs', 'argparse', 'click', 'typer', 'cac', 'meow']);
const isEnvLib = lib(['dotenv', 'python-dotenv', 'pydantic_settings']);

const SQL_TEXT = /['"`]\s*(select\s.+\sfrom|insert\s+into|update\s+\w+\s+set|delete\s+from|create\s+table)/gi;

/** TS 이외 언어(파이썬 등)는 내용 정규식으로 같은 신호를 근사한다 */
function regexSignals(file: ScannedFile): { signals: FileSignals; externalImports: string[] } {
  const text = file.content;
  const routes: string[] = [];
  for (const m of text.matchAll(/@(?:app|router|api|bp|blueprint)\.(get|post|put|patch|delete|route)\(\s*['"]([^'"]+)['"]/g)) {
    routes.push(`${m[1] === 'route' ? 'GET' : m[1]!.toUpperCase()} ${m[2]}`);
  }
  const externalImports = new Set<string>();
  if (file.language === 'python') {
    for (const m of text.matchAll(/^\s*(?:from\s+([a-zA-Z_][\w.]*)\s+import|import\s+([a-zA-Z_][\w.]*))/gm)) {
      externalImports.add((m[1] ?? m[2])!);
    }
  }
  return {
    signals: {
      jsx: 0,
      routes: routes.slice(0, 40),
      requests: [],
      sqlStrings: [...text.matchAll(SQL_TEXT)].length,
      dbCalls: [...text.matchAll(/\b(?:cursor|session|db|conn)\.(?:execute|query|add|commit)\(/g)].length,
      testCalls: [...text.matchAll(/^\s*(?:def\s+test_\w+|class\s+Test\w+)/gm)].length,
      listen: /\b(?:app|server)\.(?:run|listen)\(/.test(text) || /uvicorn\.run\(/.test(text),
      renderRoot: false,
      argv: /\bsys\.argv\b/.test(text),
      envReads: [...text.matchAll(/\bos\.(?:environ|getenv)\b/g)].length,
      schemaDefs: [...text.matchAll(/class\s+\w+\((?:BaseModel|Base|db\.Model|models\.Model)\)/g)].length,
      shebang: text.startsWith('#!'),
      pyMain: /if\s+__name__\s*==\s*['"]__main__['"]/.test(text),
    },
    externalImports: [...externalImports],
  };
}

function signalsOf(node: AnalyzedNode, file: ScannedFile): { signals: FileSignals; externalImports: string[] } {
  const meta = node.metadata ?? {};
  const ts = meta.signals as Partial<FileSignals> | undefined;
  if (ts && typeof ts.jsx === 'number') {
    return {
      signals: { ...(ts as FileSignals), pyMain: Boolean(ts.pyMain), shebang: Boolean(ts.shebang) },
      externalImports: Array.isArray(meta.externalImports) ? (meta.externalImports as string[]) : [],
    };
  }
  return regexSignals(file);
}

const short = (list: string[], n = 2) => list.slice(0, n).join(', ') + (list.length > n ? ` 외 ${list.length - n}개` : '');

function packageEntryFiles(files: ScannedFile[]): Map<string, string> {
  const entries = new Map<string, string>();
  for (const f of files) {
    if (path.posix.basename(f.relativePath) !== 'package.json') continue;
    try {
      const json = JSON.parse(f.content) as { main?: string; bin?: string | Record<string, string>; module?: string };
      const dir = path.posix.dirname(f.relativePath);
      const targets = [json.main, json.module, ...(typeof json.bin === 'string' ? [json.bin] : Object.values(json.bin ?? {}))]
        .filter((t): t is string => typeof t === 'string');
      for (const t of targets) {
        const rel = path.posix.normalize(path.posix.join(dir === '.' ? '' : dir, t));
        // dist/index.js → src/index.ts 처럼 빌드 산출물 경로를 소스로 되짚는다
        const stem = rel.replace(/\.(c|m)?js$/, '');
        for (const cand of [rel, `${stem}.ts`, `${stem}.tsx`, stem.replace(/(^|\/)dist\//, '$1src/') + '.ts', stem.replace(/(^|\/)dist\//, '$1src/') + '.js']) {
          entries.set(cand, `package.json ${json.bin ? 'bin' : 'main'} → ${t}`);
        }
      }
    } catch {
      // 잘못된 package.json은 무시
    }
  }
  return entries;
}

export function assessFileRole(input: {
  file: ScannedFile;
  signals: FileSignals;
  externalImports: string[];
  functionCount: number;
  classCount: number;
  typeOnlyCount: number;
  exportedCount: number;
  fanIn: number;
  fanOut: number;
  outgoingCalls: number;
  packageEntry: string | null;
}): CodeRoleAssessment {
  const { file, signals: s, externalImports } = input;
  const evidence: CodeRoleEvidence[] = [];
  const add = (role: CodeRole, weight: number, text: string) => evidence.push({ role, weight, text });

  const hint = pathRoleHint(file.relativePath);
  if (hint) add(hint.role, hint.strong ? 0.7 : hint.role === 'entry' ? 0.25 : 0.35, hint.reason);

  const imports = (pred: (spec: string) => boolean) => externalImports.filter(pred);
  const testLibs = imports(isTestLib);
  if (testLibs.length) add('test', 0.6, `테스트 도구 import (${short(testLibs)})`);
  if (s.testCalls >= 2) add('test', 0.4, `테스트 블록 ${s.testCalls}개 (describe/it/test)`);

  if (s.jsx > 0) add('ui', 0.5, `JSX 요소 ${s.jsx}개 렌더링`);
  const uiLibs = imports(isUiLib);
  if (uiLibs.length) add('ui', 0.2, `UI 라이브러리 import (${short(uiLibs)})`);

  if (s.renderRoot) add('entry', 0.75, '앱 루트 렌더링 (createRoot/render)');
  if (s.listen) add('entry', 0.45, '서버 listen/run 호출');
  if (s.pyMain) add('entry', 0.5, "if __name__ == '__main__' 실행 블록");
  if (s.shebang) add('entry', 0.4, '실행 스크립트 shebang');
  const cliLibs = imports(isCliLib);
  if (s.argv || cliLibs.length) add('entry', 0.3, cliLibs.length ? `CLI 인자 처리 (${short(cliLibs)})` : '명령줄 인자(argv) 사용');
  if (input.packageEntry) add('entry', 0.6, input.packageEntry);
  if (input.fanIn === 0 && input.fanOut >= 3 && (input.functionCount + input.classCount) > 0) {
    add('entry', 0.15, `다른 모듈이 import하지 않고 ${input.fanOut}개 모듈을 묶음`);
  }

  const dbLibs = imports(isDbLib);
  if (dbLibs.length) add('data', 0.5, `DB 라이브러리 import (${short(dbLibs)})`);
  if (s.sqlStrings > 0) add('data', Math.min(0.5, 0.25 + s.sqlStrings * 0.05), `SQL 문 ${s.sqlStrings}개`);
  if (s.dbCalls > 0) add('data', 0.25, `DB 호출 ${s.dbCalls}회 (prepare/query/execute 등)`);
  if (s.schemaDefs >= 2) add('data', 0.25, `스키마 · 모델 정의 ${s.schemaDefs}개`);
  const storeLibs = imports(isStoreLib);
  if (storeLibs.length) add('data', 0.35, `상태 저장소 라이브러리 (${short(storeLibs)})`);

  if (s.routes.length) add('service', 0.5, `API 엔드포인트 ${s.routes.length}개 (${short(s.routes)})`);
  if (s.requests.length) add('service', s.requests.length >= 3 ? 0.45 : 0.3, `API 요청 ${s.requests.length}개 (${short(s.requests)})`);
  const stem = path.posix.basename(file.relativePath).replace(/\.[^.]+$/, '').toLowerCase();
  if (/(service|controller|handler|manager|usecase|use-case|engine|worker|runner|orchestrat|processor|resolver)s?$/.test(stem.replace(/[-_.]/g, ''))) {
    add('service', 0.45, `서비스 계층 이름 (${path.posix.basename(file.relativePath)})`);
  }
  const serverLibs = imports(isServerLib);
  if (serverLibs.length) add('service', 0.2, `서버 프레임워크 import (${short(serverLibs)})`);
  const definitions = input.functionCount + input.classCount;
  if (definitions > 0 && input.outgoingCalls >= 2) {
    add('service', input.outgoingCalls >= 10 && definitions >= 3 ? 0.4 : 0.3, `함수 · 클래스 ${definitions}개가 다른 함수를 ${input.outgoingCalls}번 호출`);
  }
  if (definitions > 0 && input.fanIn >= 1 && input.fanIn < 4) {
    add('service', 0.15, `로직 ${definitions}개를 ${input.fanIn}개 모듈이 사용`);
  }

  const envLibs = imports(isEnvLib);
  if (envLibs.length || s.envReads >= 2) add('config', 0.3, envLibs.length ? `환경 설정 로더 (${short(envLibs)})` : `환경 변수 ${s.envReads}곳 읽기`);
  const runsSomething = s.listen || s.renderRoot || s.argv || s.pyMain || s.requests.length > 0 || s.dbCalls > 0 || input.fanOut > 1;
  if (definitions === 0 && !runsSomething && s.jsx === 0 && !s.routes.length && s.testCalls === 0) {
    if (input.typeOnlyCount > 0) add('config', 0.4, `타입 · 인터페이스 정의 ${input.typeOnlyCount}개뿐 (실행 함수 없음)`);
    else if (file.content.trim().length > 0) add('config', 0.3, '실행 함수 없이 상수 · 설정 값만 정의');
  }
  if (input.fanIn >= 4 && input.fanOut <= 1 && input.functionCount > 0) add('config', 0.3, `공용 유틸 (${input.fanIn}개 모듈이 사용, 의존 ${input.fanOut}개)`);

  const scores = new Map<CodeRole, number>();
  for (const e of evidence) scores.set(e.role, (scores.get(e.role) ?? 0) + e.weight);
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1] || CODE_ROLES.indexOf(a[0]) - CODE_ROLES.indexOf(b[0]));
  const [top, second] = ranked;
  evidence.sort((a, b) => b.weight - a.weight);
  if (!top || top[1] < 0.35) {
    return { role: null, confidence: top ? Math.round(top[1] * 100) / 100 : 0, evidence: evidence.slice(0, 6) };
  }
  let confidence = Math.min(0.95, top[1]);
  if (second && second[1] >= top[1] - 0.1) confidence *= 0.8;
  const kept = evidence.filter((e) => e.role === top[0]).concat(evidence.filter((e) => e.role !== top[0]).slice(0, 2));
  return { role: top[0], confidence: Math.round(confidence * 100) / 100, evidence: kept.slice(0, 6) };
}

// --- 기능 축 ---

const STOP_TOKENS = new Set([
  'src', 'lib', 'libs', 'app', 'apps', 'packages', 'package', 'features', 'feature', 'components', 'component', 'pages', 'page',
  'views', 'view', 'utils', 'util', 'helpers', 'helper', 'common', 'shared', 'core', 'web', 'server', 'client', 'api', 'apis',
  'service', 'services', 'route', 'routes', 'router', 'hooks', 'hook', 'store', 'stores', 'model', 'models', 'schema', 'schemas',
  'types', 'type', 'index', 'main', 'test', 'tests', 'spec', 'specs', 'mock', 'mocks', 'fixture', 'fixtures', 'config', 'configs',
  'setting', 'settings', 'constant', 'constants', 'style', 'styles', 'asset', 'assets', 'public', 'dist', 'build', 'script', 'scripts',
  'tool', 'tools', 'module', 'modules', 'base', 'default', 'new', 'get', 'set', 'use', 'the', 'and', 'for', 'with', 'from', 'data',
  'db', 'database', 'repository', 'repositories', 'repo', 'controller', 'controllers', 'handler', 'handlers', 'manager', 'provider',
  'context', 'layout', 'layouts', 'ui', 'list', 'item', 'items', 'view', 'card', 'panel', 'dialog', 'modal', 'button', 'form',
  'input', 'field', 'table', 'row', 'cell', 'icon', 'icons', 'image', 'images', 'test', 'e2e', 'unit', 'helper', 'internal', 'impl',
  'node', 'nodes', 'file', 'files', 'code', 'tsx', 'jsx', 'mjs', 'cjs', 'py', 'init', 'cli', 'bin', 'cmd', 'env', 'run', 'runner',
  'client', 'request', 'response', 'error', 'errors', 'event', 'events', 'state', 'status', 'util', 'misc', 'other', 'tmp', 'temp',
  'system', 'license', 'licence', 'readme', 'credit', 'credits', 'tsconfig', 'eslint', 'vite', 'vitest', 'lock', 'role', 'kenney',
  'app', 'entry', 'bootstrap', 'program', 'host', 'local', 'remote', 'storage', 'cache', 'migration', 'migrations', 'option', 'options',
]);

const FEATURE_SYNONYMS: Record<string, { key: string; label: string }> = {};
const synonym = (words: string[], key: string, label: string) => {
  for (const w of words) FEATURE_SYNONYMS[w] = { key, label };
};
synonym(['auth', 'login', 'logout', 'signin', 'signup', 'session', 'token', 'password', 'oauth', 'jwt', 'credential', 'credentials'], 'auth', '인증 · 로그인');
synonym(['user', 'account', 'profile', 'member'], 'account', '사용자 · 계정');
synonym(['payment', 'billing', 'checkout', 'invoice', 'subscription'], 'payment', '결제');
synonym(['search', 'finder', 'query'], 'search', '검색');
synonym(['notification', 'notify', 'alert', 'toast'], 'notification', '알림');
synonym(['chat', 'message', 'conversation'], 'chat', '대화 · 메시지');
synonym(['analysis', 'analyzer', 'analyze', 'classifier', 'categorizer', 'scanner'], 'analysis', '코드 분석');
synonym(['workspace', 'station'], 'workspace', '작업공간');
synonym(['project', 'projects'], 'project', '프로젝트');
synonym(['library', 'knowledge', 'document', 'doc', 'docs'], 'knowledge', '지식 · 문서');
synonym(['graph'], 'graph', '그래프');
synonym(['world', 'map', 'city', 'continent', 'solar', 'planet'], 'world', '월드맵 · 도시');
synonym(['device', 'devices', 'mobile', 'pairing'], 'device', '기기 연결');
synonym(['agent', 'ai', 'llm', 'claude', 'codex', 'orchestration', 'orchestrator'], 'agent', 'AI 에이전트');
synonym(['upload', 'download', 'attachment'], 'upload', '파일 업로드');
synonym(['order', 'cart', 'product', 'shop'], 'commerce', '주문 · 상품');

function singular(token: string): string {
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

export function featureTokens(filePath: string): Array<{ key: string; label: string }> {
  const parts = filePath.replace(/\\/g, '/').split('/');
  const base = parts.pop() ?? '';
  const stem = base.replace(/\.[^.]+$/, '').replace(/\.(test|spec|stories|e2e|d)$/, '');
  const raw = [...parts, stem].flatMap((seg) => seg
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+/)
    .map((t) => t.toLowerCase()));
  const out = new Map<string, { key: string; label: string }>();
  for (const t of raw) {
    if (t.length < 3 || /^\d+$/.test(t)) continue;
    const syn = FEATURE_SYNONYMS[t] ?? FEATURE_SYNONYMS[singular(t)];
    if (syn) { out.set(syn.key, syn); continue; }
    const s = singular(t);
    if (STOP_TOKENS.has(t) || STOP_TOKENS.has(s)) continue;
    out.set(s, { key: s, label: s });
  }
  return [...out.values()];
}

// --- API 요청 ↔ 엔드포인트 대조 ---

function routeMatcher(route: string): { method: string; test: (method: string, p: string) => boolean } | null {
  const [method, routePath] = route.split(' ');
  if (!method || !routePath) return null;
  const segs = routePath.split('/').filter(Boolean);
  return {
    method,
    test: (m, p) => {
      if (m !== method) return false;
      const other = p.split('/').filter(Boolean);
      if (other.length !== segs.length) return false;
      return segs.every((s, i) => s.startsWith(':') || s === '*' || other[i]!.startsWith(':') || s === other[i]);
    },
  };
}

export interface RoleAnalysisResult {
  roleCounts: Partial<Record<CodeRole | 'unclassified', number>>;
  features: CodeFeatureSummary[];
  apiLinks: number;
}

/** 노드 metadata에 codeRole · features를 채우고, API 요청 → 엔드포인트 추론 엣지를 더한다 */
export function annotateRolesAndFeatures(
  files: ScannedFile[],
  nodeMap: Map<string, AnalyzedNode>,
  edges: AnalyzedEdge[],
): RoleAnalysisResult {
  const fileByKey = new Map(files.map((f) => [makeFileKey(f.relativePath), f]));
  const fileKeyOf = (key: string) => {
    const node = nodeMap.get(key);
    return node?.filePath ? makeFileKey(node.filePath) : null;
  };
  const fanIn = new Map<string, Set<string>>();
  const fanOut = new Map<string, Set<string>>();
  const outgoingCalls = new Map<string, number>();
  for (const e of edges) {
    if (e.kind === 'contains') continue;
    const src = fileKeyOf(e.sourceKey);
    const dst = fileKeyOf(e.targetKey);
    if (!src || !dst || src === dst) {
      if (e.kind === 'calls' && src) outgoingCalls.set(src, (outgoingCalls.get(src) ?? 0) + 1);
      continue;
    }
    if (e.kind === 'calls') outgoingCalls.set(src, (outgoingCalls.get(src) ?? 0) + 1);
    if (e.kind === 'imports' || e.kind === 'calls' || e.kind === 'exports') {
      (fanOut.get(src) ?? fanOut.set(src, new Set()).get(src)!).add(dst);
      (fanIn.get(dst) ?? fanIn.set(dst, new Set()).get(dst)!).add(src);
    }
  }
  const symbolCounts = new Map<string, { fn: number; cls: number; typeOnly: number; exported: number }>();
  for (const n of nodeMap.values()) {
    if (!n.filePath || n.kind === 'file' || n.kind === 'directory' || n.kind === 'category') continue;
    const fk = makeFileKey(n.filePath);
    const c = symbolCounts.get(fk) ?? { fn: 0, cls: 0, typeOnly: 0, exported: 0 };
    if (n.kind === 'function') c.fn += 1;
    else if (n.kind === 'class') c.cls += 1;
    else if (n.kind === 'interface') c.typeOnly += 1;
    if (n.exported) c.exported += 1;
    symbolCounts.set(fk, c);
  }
  const packageEntries = packageEntryFiles(files);

  const roleCounts: RoleAnalysisResult['roleCounts'] = {};
  const roleOf = new Map<string, CodeRole | null>();
  const signalsByFile = new Map<string, FileSignals>();
  for (const [fk, file] of fileByKey) {
    const node = nodeMap.get(fk);
    if (!node) continue;
    const { signals, externalImports } = signalsOf(node, file);
    signalsByFile.set(fk, signals);
    const counts = symbolCounts.get(fk) ?? { fn: 0, cls: 0, typeOnly: 0, exported: 0 };
    // TS 타입 별칭은 노드가 없어 'export type' 줄 수로 보충한다
    const typeAliases = (file.content.match(/^export\s+type\s+\w+/gm) ?? []).length;
    const assessment = assessFileRole({
      file,
      signals,
      externalImports,
      functionCount: counts.fn,
      classCount: counts.cls,
      typeOnlyCount: counts.typeOnly + typeAliases,
      exportedCount: counts.exported,
      fanIn: fanIn.get(fk)?.size ?? 0,
      fanOut: fanOut.get(fk)?.size ?? 0,
      outgoingCalls: outgoingCalls.get(fk) ?? 0,
      packageEntry: packageEntries.get(file.relativePath) ?? null,
    });
    roleOf.set(fk, assessment.role);
    const bucket = assessment.role ?? 'unclassified';
    roleCounts[bucket] = (roleCounts[bucket] ?? 0) + 1;
    node.metadata = { ...node.metadata, codeRole: assessment };
  }

  // API 요청 → 엔드포인트 (경로 문자열 대조 · 추론)
  const routeOwners: Array<{ route: string; fileKey: string; symbolKey: string | null; matcher: NonNullable<ReturnType<typeof routeMatcher>> }> = [];
  const requesters: Array<{ request: string; fileKey: string; symbolKey: string | null }> = [];
  for (const n of nodeMap.values()) {
    if (!n.filePath) continue;
    const fk = makeFileKey(n.filePath);
    if (n.kind === 'file') {
      const s = signalsByFile.get(fk);
      for (const r of s?.routes ?? []) {
        const matcher = routeMatcher(r);
        if (matcher) routeOwners.push({ route: r, fileKey: fk, symbolKey: null, matcher });
      }
      for (const q of s?.requests ?? []) requesters.push({ request: q, fileKey: fk, symbolKey: null });
      continue;
    }
    const flow = n.metadata?.dataFlow as { routes?: string[]; requests?: string[] } | undefined;
    for (const r of flow?.routes ?? []) {
      const matcher = routeMatcher(r);
      if (matcher) routeOwners.push({ route: r, fileKey: fk, symbolKey: n.canonicalKey, matcher });
    }
    for (const q of flow?.requests ?? []) requesters.push({ request: q, fileKey: fk, symbolKey: n.canonicalKey });
  }
  let apiLinks = 0;
  const apiTargets = new Map<string, Set<string>>();
  for (const req of requesters) {
    const [method, reqPath] = req.request.split(' ');
    if (!method || !reqPath) continue;
    const owners = routeOwners.filter((o) => o.fileKey !== req.fileKey && o.matcher.test(method, reqPath));
    // 같은 요청이 파일 단위와 함수 단위로 둘 다 잡히면 함수 단위를 쓴다
    const best = owners.filter((o) => o.symbolKey) .length ? owners.filter((o) => o.symbolKey) : owners;
    for (const owner of best.slice(0, 3)) {
      edges.push({
        sourceKey: req.symbolKey ?? req.fileKey,
        targetKey: owner.symbolKey ?? owner.fileKey,
        kind: 'depends_on',
        resolution: 'heuristic',
        metadata: { flow: 'api', request: req.request, route: owner.route },
      });
      (apiTargets.get(req.fileKey) ?? apiTargets.set(req.fileKey, new Set()).get(req.fileKey)!).add(owner.fileKey);
      apiLinks += 1;
    }
  }

  // 기능 축: 이름 토큰 → 후보, 2개 이상 파일 · (역할 2종 이상 또는 3개 이상 파일)인 것만 기능으로
  const tokensByFile = new Map<string, Array<{ key: string; label: string }>>();
  const candidates = new Map<string, { label: string; files: Set<string>; roles: Set<string> }>();
  for (const [fk, file] of fileByKey) {
    // 설정 · 문서 · 라이선스 같은 비코드 파일 이름은 기능 단서로 쓰지 않는다
    if (!/\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|rb|php|cs|swift|vue|svelte|astro|sql|prisma|graphql)$/.test(file.relativePath)) continue;
    const tokens = featureTokens(file.relativePath);
    tokensByFile.set(fk, tokens);
    for (const t of tokens) {
      const c = candidates.get(t.key) ?? { label: t.label, files: new Set(), roles: new Set() };
      c.files.add(fk);
      c.roles.add(roleOf.get(fk) ?? 'unclassified');
      candidates.set(t.key, c);
    }
  }
  const totalFiles = Math.max(1, fileByKey.size);
  const chosen = new Map([...candidates.entries()]
    .filter(([, c]) => c.files.size >= 2 && (c.roles.size >= 2 || c.files.size >= 3) && c.files.size <= totalFiles * 0.6)
    .sort((a, b) => b[1].files.size - a[1].files.size)
    .slice(0, 16));
  const tagsByFile = new Map<string, CodeFeatureTag[]>();
  const addTag = (fk: string, key: string, source: CodeFeatureTag['source']) => {
    const c = chosen.get(key);
    if (!c) return;
    const list = tagsByFile.get(fk) ?? [];
    if (list.some((t) => t.key === key)) return;
    list.push({ key, label: c.label, source });
    tagsByFile.set(fk, list);
  };
  for (const [fk, tokens] of tokensByFile) for (const t of tokens) addTag(fk, t.key, 'name');
  // 넓히기 1: 테스트 파일은 검사 대상(import한 파일)의 기능을 이어받는다
  for (const [fk] of fileByKey) {
    if (roleOf.get(fk) !== 'test') continue;
    for (const dst of fanOut.get(fk) ?? []) for (const t of tagsByFile.get(dst) ?? []) if (t.source === 'name') addTag(fk, t.key, 'dependency');
  }
  // 넓히기 2: API 요청 → 엔드포인트 양쪽이 서로의 기능을 이어받는다 (기능 이름이 없는 쪽만)
  for (const [src, dsts] of apiTargets) {
    for (const dst of dsts) {
      const srcTags = (tagsByFile.get(src) ?? []).filter((t) => t.source === 'name');
      const dstTags = (tagsByFile.get(dst) ?? []).filter((t) => t.source === 'name');
      if (!srcTags.length) for (const t of dstTags) addTag(src, t.key, 'dependency');
      if (!dstTags.length) for (const t of srcTags) addTag(dst, t.key, 'dependency');
    }
  }
  const features: CodeFeatureSummary[] = [];
  for (const [key, c] of chosen) {
    const roles: CodeFeatureSummary['roles'] = {};
    let count = 0;
    for (const [fk, tags] of tagsByFile) {
      if (!tags.some((t) => t.key === key)) continue;
      count += 1;
      const r = roleOf.get(fk);
      if (r) roles[r] = (roles[r] ?? 0) + 1;
    }
    features.push({ key, label: c.label, fileCount: count, roles });
  }
  for (const [fk, tags] of tagsByFile) {
    const node = nodeMap.get(fk);
    if (node && tags.length) node.metadata = { ...node.metadata, features: tags.slice(0, 5) };
  }
  features.sort((a, b) => b.fileCount - a.fileCount);
  return { roleCounts, features, apiLinks };
}
