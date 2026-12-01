import { parseCodeNodeKey, type CodeEdge, type CodeNode, type CodeNodeKind } from '@devatlas/shared';
import type { NodeInspectionResponse } from '../../api/client';

const KIND_NAMES: Record<CodeNodeKind, string> = {
  category: '코드 카테고리',
  directory: '디렉터리',
  file: '소스 파일',
  module: '모듈',
  class: '클래스',
  interface: '인터페이스',
  function: '함수',
  method: '메서드',
};

function relatedNames(edges: CodeEdge[], key: 'sourceKey' | 'targetKey') {
  const keys = [...new Set(edges.map((edge) => edge[key]))];
  if (!keys.length) return null;
  const names = keys.slice(0, 3).map((id) => {
    const parsed = parseCodeNodeKey(id);
    return parsed?.symbol ?? parsed?.path.split('/').at(-1) ?? id;
  });
  const remaining = keys.length - names.length;
  return names.join(', ') + (remaining ? ` 외 ${remaining}개` : '');
}

export function describeCodeNode({ node, outgoingEdges, incomingEdges }: NodeInspectionResponse): string {
  const children = relatedNames(outgoingEdges.filter((edge) => edge.kind === 'contains'), 'targetKey');
  const calls = relatedNames(outgoingEdges.filter((edge) => edge.kind === 'calls' && edge.targetKey !== node.canonicalKey), 'targetKey');
  const parents = relatedNames(outgoingEdges.filter((edge) => edge.kind === 'extends' || edge.kind === 'implements'), 'targetKey');
  const imports = relatedNames(outgoingEdges.filter((edge) => edge.kind === 'imports'), 'targetKey');
  const users = relatedNames(incomingEdges.filter((edge) => edge.kind !== 'contains' && edge.sourceKey !== node.canonicalKey), 'sourceKey');
  const selfCall = outgoingEdges.some((edge) => edge.kind === 'calls' && edge.targetKey === node.canonicalKey);

  const lead = node.exported ? `외부에 공개된 ${KIND_NAMES[node.kind]}입니다.` : `${KIND_NAMES[node.kind]}입니다.`;
  const facts = [
    children && `${children}을(를) 포함합니다.`,
    calls && `${calls}을(를) 호출합니다.`,
    selfCall && '자기 자신을 호출합니다.',
    parents && `상속 또는 구현 관계가 있습니다: ${parents}.`,
    imports && `가져오는 모듈: ${imports}.`,
    users && `이 코드를 참조하는 곳: ${users}.`,
  ].filter(Boolean).slice(0, 2);
  return [lead, ...(facts.length ? facts : ['분석 그래프에서 이 노드와 연결된 프로젝트 내부 코드가 확인되지 않았습니다.'])].join(' ');
}

export function sourceDescription(node: CodeNode, content: string): string | null {
  const lines = content.split(/\r?\n/);
  const start = node.startLine ?? 1;
  let paragraph: string | undefined;
  if (node.language === 'python') {
    const surrounding = node.kind === 'file'
      ? lines.slice(0, 15).filter((line) => !line.trimStart().startsWith('#')).join('\n')
      : lines.slice(start - 1, start + 15).join('\n').replace(/^[^\n]*:\s*\n/, '');
    paragraph = surrounding.match(/^\s*(?:[rRuU])?("""|''')([\s\S]*?)\1/)?.[2];
  } else {
    const surrounding = node.kind === 'file'
      ? lines.slice(0, 20).join('\n')
      : lines.slice(Math.max(0, start - 17), start - 1).join('\n');
    const startComment = node.kind === 'file' ? surrounding.indexOf('/**') : surrounding.lastIndexOf('/**');
    if (startComment < 0 || (node.kind === 'file' && surrounding.slice(0, startComment).trim())) return null;
    const comment = surrounding.slice(startComment).match(/^\/\*\*([^]*?)\*\//);
    if (!comment || (node.kind !== 'file' && surrounding.slice(startComment + comment[0].length).trim())) return null;
    paragraph = comment[1]?.split('\n').map((line) => line.replace(/^\s*\* ?/, '')).join('\n');
  }
  const text = paragraph?.trim().split(/\n\s*\n|\n\s*@/)[0]?.replace(/\s+/g, ' ').trim();
  if (!text || /^@|copyright|all rights reserved|spdx-license|^license\b/i.test(text)) return null;
  return text.length > 180 ? text.slice(0, 177).trimEnd() + '…' : text;
}
