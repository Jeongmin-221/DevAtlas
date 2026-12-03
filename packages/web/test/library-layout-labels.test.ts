import { describe, expect, it } from 'vitest';
import type { KnowledgeItem } from '@devatlas/shared';
import {
  LIBRARY_FLOOR_CONFIG,
  applyAddCustomWing,
  applyDeleteCustomWing,
  applyFloorRename,
  applyWingRename,
  buildLibraryLabelOverrides,
  buildWingPlacementDefaults,
  populateKnowledgeLibrary,
  resolveLibraryFloorConfig,
  shelfTagFor,
} from '../src/features/knowledge/knowledge-library-model.js';
import { locateInLibrary } from '../src/features/knowledge/knowledge-meta.js';

function makeItem(overrides: Partial<KnowledgeItem>): KnowledgeItem {
  return {
    id: 'kn_1',
    projectId: 'prj_1',
    revision: 1,
    sessionId: null,
    execution: {},
    type: 'document',
    title: '샘플 문서',
    summary: '',
    contentMd: '',
    userNotesMd: '',
    status: 'active',
    tags: [],
    sourceTool: 'web',
    sourcePath: null,
    docCategory: 'project_overview',
    docCategoryLocked: false,
    contentHash: null,
    sourceModifiedAt: null,
    firstCollectedAt: null,
    lastSyncedAt: null,
    isAutoCollected: false,
    sourceExists: true,
    artifacts: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('중앙본부 메인 도서관 층·서재 커스텀 이름', () => {
  it('커스텀 층 단위·층 이름·서재 이름을 적용하되 기본 설정(프로젝트 도서관용)은 변경하지 않는다', () => {
    const custom = resolveLibraryFloorConfig({
      floors: { '1': { code: '1층', title: '전략 기획관' } },
      wings: { '1f-overview': '핵심 개요 서재' },
    });

    expect(custom[0]?.code).toBe('1층');
    expect(custom[0]?.title).toBe('전략 기획관');
    expect(custom[0]?.wings[0]?.label).toBe('핵심 개요 서재');
    expect(custom[0]?.wings[1]?.label).toBe('기획 및 요구사항');

    // 기본 설정(프로젝트 도서관)은 그대로 유지
    expect(LIBRARY_FLOOR_CONFIG[0]?.code).toBe('1F');
    expect(LIBRARY_FLOOR_CONFIG[0]?.title).toBe('프로젝트 기획');
    expect(LIBRARY_FLOOR_CONFIG[0]?.wings[0]?.label).toBe('프로젝트 개요');

    const item = makeItem({ docCategory: 'project_overview' });
    const populated = populateKnowledgeLibrary([item], custom);
    expect(populated[0]?.code).toBe('1층');
    expect(populated[0]?.wings[0]?.label).toBe('핵심 개요 서재');
    expect(populated[0]?.wings[0]?.items).toHaveLength(1);

    const loc = locateInLibrary(item, custom);
    expect(loc?.code).toBe('1층');
    expect(loc?.floorTitle).toBe('전략 기획관');
    expect(loc?.wing).toBe('핵심 개요 서재');

    const defaultLoc = locateInLibrary(item);
    expect(defaultLoc?.code).toBe('1F');
    expect(defaultLoc?.wing).toBe('프로젝트 개요');
  });

  it('기본값과 동일하거나 빈 항목은 오버라이드에서 제외한다', () => {
    const overrides = buildLibraryLabelOverrides(
      {
        1: { code: '1층', title: '프로젝트 기획' },
        2: { code: '2F', title: '기술 지식' },
      },
      {
        '1f-overview': '프로젝트 개요',
        '1f-planning': '요구사항 서재',
      },
    );

    expect(overrides).toEqual({
      floors: { '1': { code: '1층' } },
      wings: { '1f-planning': '요구사항 서재' },
      customWings: [],
    });
  });

  it('개별 층·서재 인라인 변경은 기존 커스텀 값을 보존하고 기본값·빈 입력 시 해제한다', () => {
    const step1 = applyFloorRename(null, 1, { code: '1층', title: '기획 본부' });
    expect(step1).toEqual({ floors: { '1': { code: '1층', title: '기획 본부' } }, wings: {}, customWings: [] });

    const step2 = applyWingRename(step1, '1f-overview', '핵심 서재');
    expect(step2).toEqual({
      floors: { '1': { code: '1층', title: '기획 본부' } },
      wings: { '1f-overview': '핵심 서재' },
      customWings: [],
    });

    const resetFloor = applyFloorRename(step2, 1, { code: '1F', title: '프로젝트 기획' });
    expect(resetFloor).toEqual({ floors: {}, wings: { '1f-overview': '핵심 서재' }, customWings: [] });

    const resetWing = applyWingRename(resetFloor, '1f-overview', '   ');
    expect(resetWing).toEqual({ floors: {}, wings: {}, customWings: [] });
  });

  it('중앙본부 메인 도서관 4층에는 랜덤포레스트 회귀와 RearGuard 모델 설명 서재가 배치되고 이름 변경도 가능하다', () => {
    const mainConfig = resolveLibraryFloorConfig({
      floors: { '4': { title: '학교' } },
      wings: {},
    });
    const floor4 = mainConfig.find((f) => f.floorNumber === 4)!;
    expect(floor4.title).toBe('학교');
    expect(floor4.wings.map((w) => w.id)).toEqual(['4f-random-forest', '4f-rearguard-models']);

    // 프로젝트 도서관 기본 설정(4F 검증 기록)은 그대로 유지
    const defaultFloor4 = LIBRARY_FLOOR_CONFIG.find((f) => f.floorNumber === 4)!;
    expect(defaultFloor4.title).toBe('검증 기록');
    expect(defaultFloor4.wings.map((w) => w.id)).toEqual(['4f-qa']);

    const rfItem = makeItem({ docCategory: null, tags: ['학교', '랜덤포레스트', '회귀'] });
    const loc = locateInLibrary(rfItem, mainConfig);
    expect(loc?.floor).toBe(4);
    expect(loc?.floorTitle).toBe('학교');
    expect(loc?.wingId).toBe('4f-random-forest');
    expect(loc?.wing).toBe('랜덤포레스트 회귀');

    const rgItem = makeItem({ id: 'kn_2', docCategory: null, tags: ['학교', 'RearGuard', '모델'] });
    const rgLoc = locateInLibrary(rgItem, mainConfig);
    expect(rgLoc?.floor).toBe(4);
    expect(rgLoc?.wingId).toBe('4f-rearguard-models');
    expect(rgLoc?.wing).toBe('RearGuard 모델 설명');

    const renamed = applyWingRename({ floors: { '4': { title: '학교' } }, wings: {} }, '4f-rearguard-models', 'RearGuard 비전 모델');
    expect(renamed.wings['4f-rearguard-models']).toBe('RearGuard 비전 모델');
  });

  it('커스텀 서재를 추가·이름 변경·삭제할 수 있고 선택한 서재에 자료가 정확히 배치된다', () => {
    const added = applyAddCustomWing({ floors: { '4': { title: '학교' } }, wings: {} }, 4, '운영체제', 'custom-4f-os');
    expect(added.customWings).toHaveLength(1);
    expect(added.customWings[0]).toMatchObject({ id: 'custom-4f-os', floorNumber: 4, label: '운영체제' });

    const config = resolveLibraryFloorConfig(added);
    const floor4 = config.find((f) => f.floorNumber === 4)!;
    expect(floor4.wings.map((w) => w.id)).toEqual(['4f-random-forest', '4f-rearguard-models', 'custom-4f-os']);

    const defaults = buildWingPlacementDefaults('custom-4f-os', config);
    expect(defaults.docCategory).toBeNull();
    expect(defaults.tags).toContain(shelfTagFor('custom-4f-os'));

    const doc = makeItem({ id: 'kn_os', type: 'note', docCategory: null, tags: defaults.tags });
    const loc = locateInLibrary(doc, config);
    expect(loc?.floor).toBe(4);
    expect(loc?.wingId).toBe('custom-4f-os');
    expect(loc?.wing).toBe('운영체제');

    const renamed = applyWingRename(added, 'custom-4f-os', 'OS 기말 정리');
    expect(renamed.customWings[0]?.label).toBe('OS 기말 정리');
    // 이름을 바꿔도 shelf:<id> 태그로 같은 서재에 유지된다
    const renamedLoc = locateInLibrary(doc, resolveLibraryFloorConfig(renamed));
    expect(renamedLoc?.wingId).toBe('custom-4f-os');
    expect(renamedLoc?.wing).toBe('OS 기말 정리');

    const deleted = applyDeleteCustomWing(renamed, 'custom-4f-os');
    expect(deleted.customWings).toHaveLength(0);
  });
});
