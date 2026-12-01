import type { DocumentCategory, KnowledgeItem, KnowledgeType } from '@devatlas/shared';
import { LIBRARY_FLOOR_CONFIG } from './knowledge-library-model';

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

/** 지식 항목이 도서관 어느 층·구획에 꽂히는지 (LIBRARY_FLOOR_CONFIG 선언 그대로) */
export function locateInLibrary(item: KnowledgeItem): { floor: number; code: string; floorTitle: string; wingId: string; wing: string; color: string } | null {
  for (const f of LIBRARY_FLOOR_CONFIG) {
    for (const w of f.wings) {
      if (w.matches(item)) return { floor: f.floorNumber, code: f.code, floorTitle: f.title, wingId: w.id, wing: w.label, color: f.accentColor };
    }
  }
  return null;
}
