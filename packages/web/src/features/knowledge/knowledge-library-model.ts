import type { KnowledgeItem } from '@devatlas/shared';

export interface LibraryWingDefinition {
  id: string;
  label: string;
  color: string;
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

export function populateKnowledgeLibrary(items: KnowledgeItem[]): PopulatedLibraryFloor[] {
  const floors: PopulatedLibraryFloor[] = LIBRARY_FLOOR_CONFIG.map((f) => ({
    floorNumber: f.floorNumber,
    code: f.code,
    title: f.title,
    accentColor: f.accentColor,
    totalCount: 0,
    wings: f.wings.map((w) => ({
      id: w.id,
      label: w.label,
      color: w.color,
      items: [],
      autoCount: 0,
      manualCount: 0,
    })),
  }));

  for (const item of items) {
    let placed = false;
    for (let fIdx = 0; fIdx < LIBRARY_FLOOR_CONFIG.length && !placed; fIdx += 1) {
      const fDef = LIBRARY_FLOOR_CONFIG[fIdx]!;
      for (let wIdx = 0; wIdx < fDef.wings.length; wIdx += 1) {
        if (fDef.wings[wIdx]!.matches(item)) {
          const targetFloor = floors[fIdx]!;
          const targetWing = targetFloor.wings[wIdx]!;
          targetWing.items.push(item);
          if (item.isAutoCollected) targetWing.autoCount += 1;
          else targetWing.manualCount += 1;
          targetFloor.totalCount += 1;
          placed = true;
          break;
        }
      }
    }
  }

  return floors;
}
