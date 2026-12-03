import { describe, expect, it } from 'vitest';
import { classifyCodeRole, dominantCodeRole } from '../src/features/code-world/code-role';

describe('classifyCodeRole', () => {
  it.each([
    ['packages/core/test/core.test.ts', 'test'],
    ['src/__tests__/util.ts', 'test'],
    ['pkg/handler_test.go', 'test'],
    ['tests/test_api.py', 'test'],
    ['vite.config.ts', 'config'],
    ['tsconfig.base.json', 'config'],
    ['src/constants.ts', 'config'],
    ['src/utils/format.ts', 'config'],
    ['packages/server/src/index.ts', 'entry'],
    ['src/main.tsx', 'entry'],
    ['src/App.tsx', 'entry'],
    ['app/__main__.py', 'entry'],
    ['packages/shared/src/schemas.ts', 'data'],
    ['src/db/migrations/001_init.sql', 'data'],
    ['src/store/userStore.ts', 'data'],
    ['src/components/Button.tsx', 'ui'],
    ['src/styles/app.css', 'ui'],
    ['src/hooks/useThing.ts', 'ui'],
    ['packages/core/src/services/analyzer.ts', 'service'],
    ['src/api/routes.ts', 'service'],
  ])('%s → %s', (path, role) => {
    expect(classifyCodeRole(path)).toBe(role);
  });

  it('normalizes Windows separators and case', () => {
    expect(classifyCodeRole('SRC\\Components\\Nav.TSX')).toBe('ui');
  });
});

describe('dominantCodeRole', () => {
  it('picks the most common role, ties in canonical order', () => {
    expect(dominantCodeRole(['ui', 'data', 'data'])).toBe('data');
    expect(dominantCodeRole(['data', 'ui'])).toBe('ui');
    expect(dominantCodeRole([])).toBe('service');
  });
});

describe('shortDistrictName', () => {
  it('keeps only the path tail for district labels', async () => {
    const { shortDistrictName } = await import('../src/features/world-map/code-city');
    expect(shortDistrictName('packages')).toBe('packages');
    expect(shortDistrictName('packages · web')).toBe('web');
    expect(shortDistrictName('src · features/world-map')).toBe('world-map');
    expect(shortDistrictName('packages · 기타')).toBe('packages 기타');
  });
});
