import type { DocumentCategory, KnowledgeItem, KnowledgeType } from '@devatlas/shared';
import { findWingForItem, LIBRARY_FLOOR_CONFIG, type LibraryFloorDefinition } from './knowledge-library-model';

export const KNOWLEDGE_TYPES: Array<{ value: KnowledgeType; label: string; color: string }> = [
  { value: 'session', label: '작업 세션', color: 'var(--g2)' },
  { value: 'ai_result', label: 'AI 작업 결과', color: 'var(--g3)' },
  { value: 'decision', label: '기술 의사결정', color: 'var(--g1)' },
  { value: 'experiment', label: '실험·임시 자료', color: 'var(--g5)' },
  { value: 'note', label: '개발 메모', color: 'var(--g6)' },
  { value: 'document', label: '개발 문서', color: 'var(--g4)' },
];

export const DOC_CATEGORIES: Array<{ value: DocumentCategory; label: string }> = [
  { value: 'project_overview', label: '프로젝트 개요' },
  { value: 'planning_requirements', label: '기획 및 요구사항' },
  { value: 'technical_design', label: '기술 설계' },
  { value: 'dev_rules', label: '개발 규칙' },
  { value: 'technical_decision', label: '기술적 의사결정' },
  { value: 'work_report', label: '작업 결과보고서' },
  { value: 'qa_test_record', label: 'QA 및 테스트 기록' },
  { value: 'other_doc', label: '기타 문서' },
];

export const KNOWLEDGE_STATUSES = ['active', 'superseded', 'archived'] as const;

export function typeMeta(type: KnowledgeType) {
  return KNOWLEDGE_TYPES.find((t) => t.value === type) ?? KNOWLEDGE_TYPES[KNOWLEDGE_TYPES.length - 1]!;
}

export function docCategoryLabel(cat: DocumentCategory | null | undefined): string | null {
  if (!cat) return null;
  return DOC_CATEGORIES.find((c) => c.value === cat)?.label ?? cat;
}

/** 지식 항목이 도서관 어느 층·구획에 꽂히는지 (명시적 shelf:<wingId> 태그 및 층·서재 규칙 기준) */
export function locateInLibrary(
  item: KnowledgeItem,
  floorConfig: LibraryFloorDefinition[] = LIBRARY_FLOOR_CONFIG,
): { floor: number; code: string; floorTitle: string; wingId: string; wing: string; color: string } | null {
  const hit = findWingForItem(item, floorConfig);
  if (!hit) return null;
  return {
    floor: hit.floor.floorNumber,
    code: hit.floor.code,
    floorTitle: hit.floor.title,
    wingId: hit.wing.id,
    wing: hit.wing.label,
    color: hit.floor.accentColor,
  };
}
