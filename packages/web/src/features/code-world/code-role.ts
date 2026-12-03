/**
 * 코드 파일의 역할 → 도시 지구 (순수 계산 — Three.js 없음).
 * 건물 외형과 부지 색으로 "이 파일이 무슨 일을 하는가"를 쿼터뷰에서 바로 읽히게 한다.
 * 근거: docs/art-direction/CITY_ASSET_RESEARCH.md (조합 A · Kenney)
 */

export type CodeRole = 'entry' | 'ui' | 'service' | 'data' | 'test' | 'config';

export const CODE_ROLES: readonly CodeRole[] = ['entry', 'ui', 'service', 'data', 'test', 'config'];

export const CODE_ROLE_META: Record<CodeRole, { district: string; meaning: string; color: string; lot: string }> = {
  entry: { district: '중앙정부', meaning: '엔트리포인트 · 실행 제어', color: '#e11d48', lot: '#fbd5dc' },
  ui: { district: '상업 지구', meaning: '사용자 인터페이스', color: '#2563eb', lot: '#d3e0fb' },
  service: { district: '산업 지구', meaning: '서비스 · 핵심 로직', color: '#f59e0b', lot: '#fde9c4' },
  data: { district: '물류 지구', meaning: '데이터 · 저장소', color: '#7c3aed', lot: '#e4d8fb' },
  test: { district: '연구 지구', meaning: '테스트 · 검증', color: '#16a34a', lot: '#cdeed8' },
  config: { district: '기반 시설', meaning: '설정 · 공통 유틸리티', color: '#64748b', lot: '#dde2e9' },
};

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

/** 파일 경로(저장소 상대) → 역할. 판정 순서: 테스트 > 설정 파일 > 엔트리 > 데이터 > UI > 공통 폴더 > 서비스(기본) */
export function classifyCodeRole(filePath: string): CodeRole {
  const path = filePath.replace(/\\/g, '/').toLowerCase();
  const parts = path.split('/').filter(Boolean);
  const base = parts[parts.length - 1] ?? path;
  const dirs = parts.slice(0, -1);
  const stem = base.replace(/\.[^.]+$/, '').replace(/\.(config|conf|setup)$/, '');

  if (
    /\.(test|spec|e2e|stories)\.[a-z0-9]+$/.test(base) ||
    /^test_.+\.py$/.test(base) ||
    /_test\.(go|py|rb|exs?)$/.test(base) ||
    /(tests?|spec)\.(cs|java|kt|swift)$/.test(base) ||
    dirs.some((d) => TEST_DIRS.has(d))
  ) {
    return 'test';
  }

  if (
    CONFIG_EXT.test(base) ||
    /\.(config|conf|rc)\.[a-z0-9]+$/.test(base) ||
    /^(config|settings|constants?|env|tsconfig|eslint|prettier|vite|webpack|babel|jest|vitest|tailwind|postcss)([._-]|$)/.test(base) ||
    base.startsWith('.')
  ) {
    return 'config';
  }

  const shallow = dirs.filter((d) => d !== 'src' && d !== 'app' && d !== 'lib' && d !== 'cmd').length <= 2;
  const isStyle = /\.(css|scss|sass|less|html|htm)$/.test(base);
  if (!isStyle && ENTRY_STEMS.has(stem)) return 'entry';
  if ((stem === 'index' && dirs.length <= 1) || (stem === 'index' && shallow && dirs.at(-1) === 'src')) {
    return 'entry';
  }

  if (DATA_EXT.test(base) || dirs.some((d) => DATA_DIRS.has(d)) || /(schema|model|repository|repo|store|entity|dao|migration)s?$/.test(stem)) {
    return 'data';
  }

  if (UI_EXT.test(base) || dirs.some((d) => UI_DIRS.has(d))) return 'ui';

  if (dirs.some((d) => CONFIG_DIRS.has(d)) || /(util|utils|helper|helpers|constants?|types?)$/.test(stem)) return 'config';

  return 'service';
}

/** 건물 무리의 대표 역할 (동률이면 CODE_ROLES 순서) */
export function dominantCodeRole(roles: readonly CodeRole[]): CodeRole {
  const counts = new Map<CodeRole, number>();
  for (const r of roles) counts.set(r, (counts.get(r) ?? 0) + 1);
  let best: CodeRole = 'service';
  let bestN = 0;
  for (const r of CODE_ROLES) {
    const n = counts.get(r) ?? 0;
    if (n > bestN) {
      best = r;
      bestN = n;
    }
  }
  return best;
}
