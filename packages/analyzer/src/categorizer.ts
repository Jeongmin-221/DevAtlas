import { makeCategoryKey, normalizePosixPath } from '@devatlas/shared';

export interface CategoryInfo {
  categoryKey: string;
  categoryName: string;
}

/**
 * 프로젝트 디렉터리·모듈 구조를 기반으로 관련 파일을 카테고리별로 그룹화한다.
 * - 모노레포 (`packages/<pkg>/...`, `apps/<app>/...`): 패키지 단위 카테고리
 * - 일반 프로젝트 (`src/<module>/...`): `src/<module>` 단위 카테고리
 * - 기타 상위 디렉터리: 최상위 디렉터리 단위
 * - 루트 파일: `root`
 */
export function classifyCategory(relativePosixPath: string): CategoryInfo {
  const norm = normalizePosixPath(relativePosixPath);
  const parts = norm.split('/').filter(Boolean);

  if (parts.length <= 1) {
    return { categoryKey: makeCategoryKey('root'), categoryName: 'root' };
  }

  const first = parts[0]!;
  const second = parts[1];

  if ((first === 'packages' || first === 'apps' || first === 'services') && second && parts.length >= 3) {
    const catPath = `${first}/${second}`;
    return { categoryKey: makeCategoryKey(catPath), categoryName: catPath };
  }

  if ((first === 'src' || first === 'lib' || first === 'app') && second && parts.length >= 3) {
    const catPath = `${first}/${second}`;
    return { categoryKey: makeCategoryKey(catPath), categoryName: catPath };
  }

  return { categoryKey: makeCategoryKey(first), categoryName: first };
}
