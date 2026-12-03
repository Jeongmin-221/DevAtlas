import type {
  CustomLibraryWing,
  DocumentCategory,
  KnowledgeItem,
  LibraryLayoutLabels,
  UpdateLibraryLayoutLabelsInput,
} from '@devatlas/shared';

export interface LibraryWingDefinition {
  id: string;
  label: string;
  color: string;
  isCustom?: boolean;
  matches: (item: KnowledgeItem) => boolean;
}

export interface LibraryFloorDefinition {
  floorNumber: number;
  code: string;
  title: string;
  accentColor: string;
  wings: LibraryWingDefinition[];
}

export interface PopulatedLibraryWing {
  id: string;
  label: string;
  color: string;
  isCustom?: boolean;
  items: KnowledgeItem[];
  autoCount: number;
  manualCount: number;
}

export interface PopulatedLibraryFloor {
  floorNumber: number;
  code: string;
  title: string;
  accentColor: string;
  totalCount: number;
  wings: PopulatedLibraryWing[];
}

/**
 * 추후 층 수와 분류를 쉽게 변경할 수 있도록 선언적으로 분리된 도서관 층·구획 정의.
 * 기존 KnowledgeItem 스키마(type + docCategory)를 손실 없이 그대로 매핑한다.
 */
export const LIBRARY_FLOOR_CONFIG: LibraryFloorDefinition[] = [
  {
    floorNumber: 1,
    code: '1F',
    title: '프로젝트 기획',
    accentColor: '#d98a6c',
    wings: [
      {
        id: '1f-overview',
        label: '프로젝트 개요',
        color: '#e8b49c',
        matches: (i) => i.docCategory === 'project_overview',
      },
      {
        id: '1f-planning',
        label: '기획 및 요구사항',
        color: '#dfc092',
        matches: (i) => i.docCategory === 'planning_requirements',
      },
    ],
  },
  {
    floorNumber: 2,
    code: '2F',
    title: '기술 지식',
    accentColor: '#5690ab',
    wings: [
      {
        id: '2f-design',
        label: '기술 설계',
        color: '#7aa5b2',
        matches: (i) => i.docCategory === 'technical_design',
      },
      {
        id: '2f-rules',
        label: '개발 규칙',
        color: '#88b3a8',
        matches: (i) => i.docCategory === 'dev_rules',
      },
      {
        id: '2f-decisions',
        label: '기술적 의사결정',
        color: '#6d8dc4',
        matches: (i) => i.docCategory === 'technical_decision' || (!i.docCategory && i.type === 'decision'),
      },
    ],
  },
  {
    floorNumber: 3,
    code: '3F',
    title: '개발 기록',
    accentColor: '#6b9d73',
    wings: [
      {
        id: '3f-reports',
        label: '작업 결과보고서',
        color: '#8fb88f',
        matches: (i) => i.docCategory === 'work_report',
      },
      {
        id: '3f-sessions',
        label: '작업 세션 · AI 결과',
        color: '#a3c496',
        matches: (i) => !i.docCategory && (i.type === 'session' || i.type === 'ai_result'),
      },
    ],
  },
  {
    floorNumber: 4,
    code: '4F',
    title: '검증 기록',
    accentColor: '#c9934c',
    wings: [
      {
        id: '4f-qa',
        label: 'QA 및 테스트 기록',
        color: '#dfba78',
        matches: (i) => i.docCategory === 'qa_test_record',
      },
    ],
  },
  {
    floorNumber: 5,
    code: '5F',
    title: '연구 및 기타',
    accentColor: '#8d7db8',
    wings: [
      {
        id: '5f-experiments',
        label: '실험 및 개발 메모',
        color: '#b4a5d6',
        matches: (i) => !i.docCategory && (i.type === 'experiment' || i.type === 'note'),
      },
      {
        id: '5f-other',
        label: '기타 문서',
        color: '#a9b6c4',
        matches: () => true, // 미분류·기타 문서 폴백 (데이터 누락 방지)
      },
    ],
  },
];

/**
 * 중앙본부 메인 도서관에만 적용되는 층별 서재 구성 오버라이드 (프로젝트 도서관에는 영향 없음).
 * 4층(학교)은 QA 및 테스트 기록 대신 랜덤포레스트 회귀 · RearGuard 모델 설명 서재로 구성한다.
 */
export const MAIN_LIBRARY_FLOOR_WINGS_OVERRIDE: Record<number, LibraryWingDefinition[]> = {
  4: [
    {
      id: '4f-random-forest',
      label: '랜덤포레스트 회귀',
      color: '#d4a359',
      matches: (i) =>
        (i.tags ?? []).some((t) => {
          const norm = t.trim().toLowerCase();
          return norm === '랜덤포레스트' || norm === 'random-forest' || norm === '랜덤포레스트 회귀';
        }),
    },
    {
      id: '4f-rearguard-models',
      label: 'RearGuard 모델 설명',
      color: '#dfba78',
      matches: (i) =>
        (i.tags ?? []).some((t) => {
          const norm = t.trim().toLowerCase();
          return norm === 'rearguard' || norm === 'rearguard-model' || norm === 'rearguard 모델';
        }),
    },
  ],
};

function getMainLibraryBaseConfig(): LibraryFloorDefinition[] {
  return LIBRARY_FLOOR_CONFIG.map((floor) => {
    const customWings = MAIN_LIBRARY_FLOOR_WINGS_OVERRIDE[floor.floorNumber];
    if (!customWings) return floor;
    return {
      ...floor,
      wings: customWings,
    };
  });
}

const CUSTOM_WING_COLORS = ['#6d9dc5', '#d4a359', '#7db08c', '#c988a5', '#8c88c4', '#69a8a2', '#d48c6a', '#a3b36b'] as const;

export const SHELF_TAG_PREFIX = 'shelf:';

export function shelfTagFor(wingId: string): string {
  return `${SHELF_TAG_PREFIX}${wingId}`;
}

export type PartialLibraryLayout = Pick<LibraryLayoutLabels, 'floors' | 'wings'> & {
  customWings?: CustomLibraryWing[];
};

function makeCustomWingDefinition(cw: CustomLibraryWing, fallbackIndex: number): LibraryWingDefinition {
  const explicitTag = shelfTagFor(cw.id).toLowerCase();
  const labelNorm = cw.label.trim().toLowerCase();
  return {
    id: cw.id,
    label: cw.label,
    color: cw.color ?? CUSTOM_WING_COLORS[fallbackIndex % CUSTOM_WING_COLORS.length]!,
    isCustom: true,
    matches: (item) =>
      (item.tags ?? []).some((t) => {
        const norm = t.trim().toLowerCase();
        return norm === explicitTag || (labelNorm.length > 0 && norm === labelNorm);
      }),
  };
}

export function resolveLibraryFloorConfig(
  overrides?: PartialLibraryLayout | null,
): LibraryFloorDefinition[] {
  const base = getMainLibraryBaseConfig();
  if (!overrides) return base;
  const customWings = overrides.customWings ?? [];
  return base.map((floor) => {
    const floorOverride = overrides.floors?.[String(floor.floorNumber)];
    const code = floorOverride?.code?.trim() || floor.code;
    const title = floorOverride?.title?.trim() || floor.title;
    const builtInWings = floor.wings.map((wing) => ({
      ...wing,
      label: overrides.wings?.[wing.id]?.trim() || wing.label,
    }));
    const floorCustomWings = customWings
      .filter((cw) => cw.floorNumber === floor.floorNumber)
      .map((cw, idx) => makeCustomWingDefinition(cw, floor.floorNumber + idx));

    // 5층의 '5f-other'(폴백)는 항상 마지막에 유지하고, 나머지 층은 기본 서재 뒤에 커스텀 서재를 배치
    let wings: LibraryWingDefinition[];
    const fallbackIdx = builtInWings.findIndex((w) => w.id === '5f-other');
    if (fallbackIdx >= 0 && floorCustomWings.length > 0) {
      wings = [
        ...builtInWings.slice(0, fallbackIdx),
        ...floorCustomWings,
        ...builtInWings.slice(fallbackIdx),
      ];
    } else {
      wings = [...builtInWings, ...floorCustomWings];
    }
    return {
      ...floor,
      code,
      title,
      wings,
    };
  });
}

export function buildLibraryLabelOverrides(
  floorDrafts: Record<number, { code: string; title: string }>,
  wingDrafts: Record<string, string>,
  customWings: CustomLibraryWing[] = [],
): UpdateLibraryLayoutLabelsInput {
  const floors: UpdateLibraryLayoutLabelsInput['floors'] = {};
  const wings: UpdateLibraryLayoutLabelsInput['wings'] = {};

  for (const def of getMainLibraryBaseConfig()) {
    const draft = floorDrafts[def.floorNumber];
    if (draft) {
      const code = draft.code.trim();
      const title = draft.title.trim();
      const customCode = code && code !== def.code ? code : undefined;
      const customTitle = title && title !== def.title ? title : undefined;
      if (customCode || customTitle) {
        floors[String(def.floorNumber)] = {
          ...(customCode ? { code: customCode } : {}),
          ...(customTitle ? { title: customTitle } : {}),
        };
      }
    }
    for (const wing of def.wings) {
      const label = wingDrafts[wing.id]?.trim();
      if (label && label !== wing.label) {
        wings[wing.id] = label;
      }
    }
  }

  return { floors, wings, customWings };
}

export function applyFloorRename(
  current: PartialLibraryLayout | null | undefined,
  floorNumber: number,
  next: { code: string; title: string },
): UpdateLibraryLayoutLabelsInput {
  const def = getMainLibraryBaseConfig().find((f) => f.floorNumber === floorNumber);
  const floors: UpdateLibraryLayoutLabelsInput['floors'] = { ...(current?.floors ?? {}) };
  const wings: UpdateLibraryLayoutLabelsInput['wings'] = { ...(current?.wings ?? {}) };
  const customWings: CustomLibraryWing[] = [...(current?.customWings ?? [])];
  if (!def) return { floors, wings, customWings };

  const code = next.code.trim();
  const title = next.title.trim();
  const customCode = code && code !== def.code ? code : undefined;
  const customTitle = title && title !== def.title ? title : undefined;
  const key = String(floorNumber);
  if (customCode || customTitle) {
    floors[key] = {
      ...(customCode ? { code: customCode } : {}),
      ...(customTitle ? { title: customTitle } : {}),
    };
  } else {
    delete floors[key];
  }
  return { floors, wings, customWings };
}

export function applyWingRename(
  current: PartialLibraryLayout | null | undefined,
  wingId: string,
  nextLabel: string,
): UpdateLibraryLayoutLabelsInput {
  const floors: UpdateLibraryLayoutLabelsInput['floors'] = { ...(current?.floors ?? {}) };
  const wings: UpdateLibraryLayoutLabelsInput['wings'] = { ...(current?.wings ?? {}) };
  const customWings: CustomLibraryWing[] = (current?.customWings ?? []).map((cw) => ({ ...cw }));

  const label = nextLabel.trim();
  const customIdx = customWings.findIndex((cw) => cw.id === wingId);
  if (customIdx >= 0) {
    if (label) customWings[customIdx]!.label = label;
    return { floors, wings, customWings };
  }

  const def = getMainLibraryBaseConfig().flatMap((f) => f.wings).find((w) => w.id === wingId);
  if (!def) return { floors, wings, customWings };

  if (label && label !== def.label) {
    wings[wingId] = label;
  } else {
    delete wings[wingId];
  }
  return { floors, wings, customWings };
}

export function applyAddCustomWing(
  current: PartialLibraryLayout | null | undefined,
  floorNumber: number,
  label: string,
  customId?: string,
): UpdateLibraryLayoutLabelsInput {
  const floors: UpdateLibraryLayoutLabelsInput['floors'] = { ...(current?.floors ?? {}) };
  const wings: UpdateLibraryLayoutLabelsInput['wings'] = { ...(current?.wings ?? {}) };
  const customWings: CustomLibraryWing[] = (current?.customWings ?? []).map((cw) => ({ ...cw }));
  const trimmed = label.trim().slice(0, 60);
  if (!trimmed) return { floors, wings, customWings };

  const id =
    customId && /^custom-[a-z0-9_-]{2,48}$/.test(customId)
      ? customId
      : `custom-${floorNumber}f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const color = CUSTOM_WING_COLORS[(floorNumber + customWings.length) % CUSTOM_WING_COLORS.length]!;
  customWings.push({ id, floorNumber, label: trimmed, color });
  return { floors, wings, customWings };
}

export function applyDeleteCustomWing(
  current: PartialLibraryLayout | null | undefined,
  wingId: string,
): UpdateLibraryLayoutLabelsInput {
  const floors: UpdateLibraryLayoutLabelsInput['floors'] = { ...(current?.floors ?? {}) };
  const wings: UpdateLibraryLayoutLabelsInput['wings'] = { ...(current?.wings ?? {}) };
  delete wings[wingId];
  const customWings = (current?.customWings ?? []).filter((cw) => cw.id !== wingId);
  return { floors, wings, customWings };
}

/** 특정 서재에 새 문서를 바로 꽂기 위한 기본 분류·태그 계산 */
export function buildWingPlacementDefaults(
  wingId: string,
  floorConfig: LibraryFloorDefinition[],
): { docCategory: DocumentCategory | null; tags: string[] } {
  const wing = floorConfig.flatMap((f) => f.wings).find((w) => w.id === wingId);
  if (!wing) return { docCategory: null, tags: [] };
  if (wing.isCustom) {
    return { docCategory: null, tags: [shelfTagFor(wing.id), wing.label] };
  }
  switch (wing.id) {
    case '1f-overview': return { docCategory: 'project_overview', tags: [] };
    case '1f-planning': return { docCategory: 'planning_requirements', tags: [] };
    case '2f-design': return { docCategory: 'technical_design', tags: [] };
    case '2f-rules': return { docCategory: 'dev_rules', tags: [] };
    case '2f-decisions': return { docCategory: 'technical_decision', tags: [] };
    case '3f-reports': return { docCategory: 'work_report', tags: [] };
    case '4f-qa': return { docCategory: 'qa_test_record', tags: [] };
    case '4f-random-forest': return { docCategory: null, tags: ['학교', '랜덤포레스트'] };
    case '4f-rearguard-models': return { docCategory: null, tags: ['학교', 'RearGuard'] };
    default: return { docCategory: null, tags: [] };
  }
}

/** 지식 항목이 어느 층·서재에 속하는지 판별 (명시적 shelf:<wingId> 태그를 최우선 적용) */
export function findWingForItem(
  item: KnowledgeItem,
  floorConfig: LibraryFloorDefinition[] = LIBRARY_FLOOR_CONFIG,
): { fIdx: number; wIdx: number; floor: LibraryFloorDefinition; wing: LibraryWingDefinition } | null {
  const explicitIds = new Set<string>();
  for (const tag of item.tags ?? []) {
    const norm = tag.trim().toLowerCase();
    if (norm.startsWith(SHELF_TAG_PREFIX)) {
      explicitIds.add(norm.slice(SHELF_TAG_PREFIX.length));
    }
  }
  if (explicitIds.size > 0) {
    for (let fIdx = 0; fIdx < floorConfig.length; fIdx += 1) {
      const floor = floorConfig[fIdx]!;
      for (let wIdx = 0; wIdx < floor.wings.length; wIdx += 1) {
        const wing = floor.wings[wIdx]!;
        if (explicitIds.has(wing.id.toLowerCase())) {
          return { fIdx, wIdx, floor, wing };
        }
      }
    }
  }

  for (let fIdx = 0; fIdx < floorConfig.length; fIdx += 1) {
    const floor = floorConfig[fIdx]!;
    for (let wIdx = 0; wIdx < floor.wings.length; wIdx += 1) {
      const wing = floor.wings[wIdx]!;
      if (wing.matches(item)) {
        return { fIdx, wIdx, floor, wing };
      }
    }
  }
  return null;
}

export function populateKnowledgeLibrary(
  items: KnowledgeItem[],
  floorConfig: LibraryFloorDefinition[] = LIBRARY_FLOOR_CONFIG,
): PopulatedLibraryFloor[] {
  const floors: PopulatedLibraryFloor[] = floorConfig.map((f) => ({
    floorNumber: f.floorNumber,
    code: f.code,
    title: f.title,
    accentColor: f.accentColor,
    totalCount: 0,
    wings: f.wings.map((w) => ({
      id: w.id,
      label: w.label,
      color: w.color,
      isCustom: w.isCustom,
      items: [],
      autoCount: 0,
      manualCount: 0,
    })),
  }));

  for (const item of items) {
    const hit = findWingForItem(item, floorConfig);
    if (!hit) continue;
    const targetFloor = floors[hit.fIdx]!;
    const targetWing = targetFloor.wings[hit.wIdx]!;
    targetWing.items.push(item);
    if (item.isAutoCollected) targetWing.autoCount += 1;
    else targetWing.manualCount += 1;
    targetFloor.totalCount += 1;
  }

  return floors;
}
