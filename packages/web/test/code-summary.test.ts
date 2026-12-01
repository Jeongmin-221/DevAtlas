import { describe, expect, it } from 'vitest';
import type { CodeEdge, CodeNode } from '@devatlas/shared';
import { describeCodeNode, sourceDescription } from '../src/components/space/code-summary.js';

const node = {
  canonicalKey: 'symbol:src/index.ts#run', kind: 'function', language: 'typescript', exported: true, startLine: 5,
} as CodeNode;
const related = { links: [], sessions: [], codeNodeKeys: [], knowledgeItems: [], wikiPages: [] };

describe('code selection summary', () => {
  it('uses actual relationships and recognizes recursive calls', () => {
    const outgoingEdges = [
      { kind: 'calls', targetKey: 'symbol:src/util.ts#parse' },
      { kind: 'calls', targetKey: node.canonicalKey },
    ] as CodeEdge[];
    const summary = describeCodeNode({ node, incomingEdges: [], outgoingEdges, related });
    expect(summary).toContain('외부에 공개된 함수');
    expect(summary).toContain('parse을(를) 호출');
    expect(summary).toContain('자기 자신을 호출');
  });

  it('does not infer behavior from a name when the graph has no relationships', () => {
    expect(describeCodeNode({ node, incomingEdges: [], outgoingEdges: [], related })).toContain('연결된 프로젝트 내부 코드가 확인되지 않았습니다.');
  });

  it('uses the adjacent doc comment and omits tags and license text', () => {
    const source = ['/**', ' * 입력을 읽고 작업을 시작합니다.', ' * @returns status', ' */', 'export function run() {}'].join('\n');
    expect(sourceDescription(node, source)).toBe('입력을 읽고 작업을 시작합니다.');
    expect(sourceDescription({ ...node, kind: 'file' }, '/** SPDX-License-Identifier: MIT */\nexport {};')).toBeNull();
    expect(sourceDescription({ ...node, startLine: 6 }, source + '\nexport function next() {}')).toBeNull();
  });

  it('uses the docstring from a Python declaration body', () => {
    const source = 'def run(value):\n    """요청을 처리합니다.\n\n    Args:\n        value: 입력.\n    """\n    return value';
    expect(sourceDescription({ ...node, language: 'python', startLine: 1 }, source)).toBe('요청을 처리합니다.');
  });
});
