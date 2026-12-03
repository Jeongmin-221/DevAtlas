/**
 * 코드 파일의 기술적 역할 (도시 지구) 공용 정의.
 * - 분석기: 경로 규칙 + AST · import · 호출 · 엔드포인트 · DB 접근 근거를 합쳐 역할 · 근거 · 신뢰도를 파일 노드 metadata.codeRole에 남긴다.
 * - 웹: metadata.codeRole을 우선 쓰고, 없는(옛) 스냅샷만 경로 규칙으로 대신한다.
 */

export type CodeRole = 'entry' | 'ui' | 'service' | 'data' | 'test' | 'config';

export const CODE_ROLES: readonly CodeRole[] = ['entry', 'ui', 'service', 'data', 'test', 'config'];

export interface CodeRoleEvidence {
  role: CodeRole;
  /** 사람이 읽는 근거 한 줄 (예: "vitest import", "GET /api/v1/projects 엔드포인트 등록") */
  text: string;
  weight: number;
}

export interface CodeRoleAssessment {
  /** 근거가 모자라면 null (무리하게 지구에 넣지 않는다) */
  role: CodeRole | null;
  /** 0..1 */
  confidence: number;
  /** 무게 순 근거 (채택 역할 + 경쟁 역할 일부) */
  evidence: CodeRoleEvidence[];
}

/** 실제 서비스 기능 축 (기술 역할과 별개). 한 파일이 여러 기능에 걸칠 수 있다. */
export interface CodeFeatureTag {
  key: string;
  label: string;
  /** name: 경로 · 이름에서 직접, dependency: 의존 관계로 추론 */
  source: 'name' | 'dependency';
}

export interface CodeFeatureSummary {
  key: string;
  label: string;
  fileCount: number;
  roles: Partial<Record<CodeRole, number>>;
}

const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'spec', 'specs', 'e2e', '__mocks__', 'mocks', 'fixtures', 'fixture', 'testing']);
const DATA_DIRS = new Set([
  'db', 'database', 'databases', 'model', 'models', 'schema', 'schemas', 'repository', 'repositories', 'repo', 'repos',
  'store', 'stores', 'migrations', 'migration', 'entity', 'entities', 'dao', 'storage', 'cache', 'data', 'persistence', 'prisma', 'sql',
]);
const UI_DIRS = new Set([
  'components', 'component', 'pages', 'page', 'views', 'view', 'screens', 'screen', 'ui', 'layouts', 'layout', 'widgets',
  'widget', 'hooks', 'styles', 'style', 'templates', 'public', 'assets', 'frontend',
]);
const CONFIG_DIRS = new Set([
  'config', 'configs', 'configuration', 'settings', 'utils', 'util', 'utilities', 'helpers', 'helper', 'common', 'constants',
  'scripts', 'script', 'tools', 'tooling', 'types', 'typings', '@types', 'env', 'deploy', 'infra', '.github', 'ci',
]);
const ENTRY_STEMS = new Set(['main', 'app', 'server', 'cli', '__main__', 'program', 'bootstrap', 'entry', 'manage', 'wsgi', 'asgi']);

const UI_EXT = /\.(tsx|jsx|vue|svelte|astro|css|scss|sass|less|html|htm)$/;
const DATA_EXT = /\.(sql|prisma|graphql|gql|proto)$/;
const CONFIG_EXT = /\.(json|ya?ml|toml|ini|env|conf|cfg|lock)$/;

/**
 * 경로 · 파일명만으로 보이는 역할 단서. 단서가 없으면 null.
 * 판정 순서: 테스트 > 설정 파일 > 엔트리 > 데이터 > UI > 공통 폴더
 */
export function pathRoleHint(filePath: string): { role: CodeRole; reason: string; strong: boolean } | null {
  const path = filePath.replace(/\\/g, '/').toLowerCase();
  const parts = path.split('/').filter(Boolean);
  const base = parts[parts.length - 1] ?? path;
  const dirs = parts.slice(0, -1);
  const stem = base.replace(/\.[^.]+$/, '').replace(/\.(config|conf|setup)$/, '');

  if (/\.(test|spec|e2e|stories)\.[a-z0-9]+$/.test(base) || /^test_.+\.py$/.test(base) || /_test\.(go|py|rb|exs?)$/.test(base)
    || /(tests?|spec)\.(cs|java|kt|swift)$/.test(base)) {
    return { role: 'test', reason: `테스트 파일명 (${base})`, strong: true };
  }
  const testDir = dirs.find((d) => TEST_DIRS.has(d));
  if (testDir) return { role: 'test', reason: `${testDir}/ 폴더`, strong: false };

  if (CONFIG_EXT.test(base) || /\.(config|conf|rc)\.[a-z0-9]+$/.test(base)
    || /^(config|settings|constants?|env|tsconfig|eslint|prettier|vite|webpack|babel|jest|vitest|tailwind|postcss)([._-]|$)/.test(base)
    || base.startsWith('.')) {
    return { role: 'config', reason: `설정 파일명 (${base})`, strong: true };
  }

  const shallow = dirs.filter((d) => d !== 'src' && d !== 'app' && d !== 'lib' && d !== 'cmd').length <= 2;
  const isStyle = /\.(css|scss|sass|less|html|htm)$/.test(base);
  if (!isStyle && ENTRY_STEMS.has(stem)) return { role: 'entry', reason: `진입점 이름 (${base})`, strong: false };
  if ((stem === 'index' && dirs.length <= 1) || (stem === 'index' && shallow && dirs.at(-1) === 'src')) {
    return { role: 'entry', reason: `패키지 최상위 index (${base})`, strong: false };
  }

  if (DATA_EXT.test(base)) return { role: 'data', reason: `데이터 정의 확장자 (${base})`, strong: true };
  const dataDir = dirs.find((d) => DATA_DIRS.has(d));
  if (dataDir) return { role: 'data', reason: `${dataDir}/ 폴더`, strong: false };
  if (/(schema|model|repository|repo|store|entity|dao|migration)s?$/.test(stem)) return { role: 'data', reason: `데이터 계층 이름 (${stem})`, strong: false };

  if (isStyle) return { role: 'ui', reason: `스타일 · 마크업 파일 (${base})`, strong: true };
  if (UI_EXT.test(base)) return { role: 'ui', reason: `UI 컴포넌트 확장자 (${base})`, strong: false };
  const uiDir = dirs.find((d) => UI_DIRS.has(d));
  if (uiDir) return { role: 'ui', reason: `${uiDir}/ 폴더`, strong: false };

  const configDir = dirs.find((d) => CONFIG_DIRS.has(d));
  if (configDir) return { role: 'config', reason: `${configDir}/ 폴더`, strong: false };
  if (/(util|utils|helper|helpers|constants?|types?)$/.test(stem)) return { role: 'config', reason: `공통 유틸 이름 (${stem})`, strong: false };

  return null;
}

/** 경로만으로 고른 역할 (단서 없으면 서비스). 분석 근거가 없는 옛 스냅샷용 대체 규칙. */
export function classifyCodeRole(filePath: string): CodeRole {
  return pathRoleHint(filePath)?.role ?? 'service';
}

function isRole(value: unknown): value is CodeRole {
  return typeof value === 'string' && (CODE_ROLES as readonly string[]).includes(value);
}

/** 파일 노드 metadata.codeRole을 안전하게 읽는다 (없거나 모양이 다르면 null) */
export function readCodeRoleAssessment(metadata: Record<string, unknown> | null | undefined): CodeRoleAssessment | null {
  const raw = metadata?.codeRole as Partial<CodeRoleAssessment> | undefined;
  if (!raw || typeof raw !== 'object' || typeof raw.confidence !== 'number') return null;
  const role = raw.role === null ? null : isRole(raw.role) ? raw.role : undefined;
  if (role === undefined) return null;
  const evidence = Array.isArray(raw.evidence)
    ? raw.evidence.filter((e): e is CodeRoleEvidence => Boolean(e) && isRole(e.role) && typeof e.text === 'string' && typeof e.weight === 'number')
    : [];
  return { role, confidence: raw.confidence, evidence };
}

/** 파일 노드 metadata.features를 안전하게 읽는다 */
export function readCodeFeatures(metadata: Record<string, unknown> | null | undefined): CodeFeatureTag[] {
  const raw = metadata?.features;
  if (!Array.isArray(raw)) return [];
  return raw.filter((f): f is CodeFeatureTag => Boolean(f) && typeof f.key === 'string' && typeof f.label === 'string'
    && (f.source === 'name' || f.source === 'dependency'));
}
