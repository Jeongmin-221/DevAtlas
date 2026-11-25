import { describe, expect, it } from 'vitest';
import type { CodeGraph } from '@devatlas/shared';
import { computeFocusNeighborhood, computeVisible3DGraph } from '../src/features/graph/layout.js';

const mockGraph: CodeGraph = {
  snapshot: {
    id: 'snp_1',
    projectId: 'prj_1',
    status: 'completed',
    gitCommit: null,
    gitBranch: 'main',
    fileCount: 2,
    nodeCount: 5,
    edgeCount: 3,
    stats: {},
    errorMessage: null,
    startedAt: '2026-11-25T00:00:00Z',
    completedAt: '2026-11-25T00:00:01Z',
  },
  nodes: [
    {
      id: 'n1',
      projectId: 'prj_1',
      snapshotId: 'snp_1',
      canonicalKey: 'category:packages/core',
      kind: 'category',
      name: 'packages/core',
      filePath: null,
      parentKey: null,
      categoryKey: 'category:packages/core',
      language: null,
      startLine: null,
      endLine: null,
      signature: null,
      exported: false,
      contentHash: null,
      metadata: {},
    },
    {
      id: 'n2',
      projectId: 'prj_1',
      snapshotId: 'snp_1',
      canonicalKey: 'category:packages/server',
      kind: 'category',
      name: 'packages/server',
      filePath: null,
      parentKey: null,
      categoryKey: 'category:packages/server',
      language: null,
      startLine: null,
      endLine: null,
      signature: null,
      exported: false,
      contentHash: null,
      metadata: {},
    },
    {
      id: 'n3',
      projectId: 'prj_1',
      snapshotId: 'snp_1',
      canonicalKey: 'file:packages/core/src/db.ts',
      kind: 'file',
      name: 'db.ts',
      filePath: 'packages/core/src/db.ts',
      parentKey: 'category:packages/core',
      categoryKey: 'category:packages/core',
      language: 'typescript',
      startLine: 1,
      endLine: 10,
      signature: null,
      exported: true,
      contentHash: 'h1',
      metadata: {},
    },
    {
      id: 'n4',
      projectId: 'prj_1',
      snapshotId: 'snp_1',
      canonicalKey: 'file:packages/server/src/app.ts',
      kind: 'file',
      name: 'app.ts',
      filePath: 'packages/server/src/app.ts',
      parentKey: 'category:packages/server',
      categoryKey: 'category:packages/server',
      language: 'typescript',
      startLine: 1,
      endLine: 20,
      signature: null,
      exported: true,
      contentHash: 'h2',
      metadata: {},
    },
    {
      id: 'n5',
      projectId: 'prj_1',
      snapshotId: 'snp_1',
      canonicalKey: 'symbol:packages/core/src/db.ts#migrate',
      kind: 'function',
      name: 'migrate',
      filePath: 'packages/core/src/db.ts',
      parentKey: 'file:packages/core/src/db.ts',
      categoryKey: 'category:packages/core',
      language: 'typescript',
      startLine: 2,
      endLine: 8,
      signature: 'migrate()',
      exported: true,
      contentHash: 'h3',
      metadata: {},
    },
  ],
  edges: [
    {
      id: 'e1',
      projectId: 'prj_1',
      snapshotId: 'snp_1',
      sourceKey: 'file:packages/server/src/app.ts',
      targetKey: 'file:packages/core/src/db.ts',
      kind: 'imports',
      resolution: 'resolved_import',
      weight: 1,
      metadata: {},
    },
    {
      id: 'e2',
      projectId: 'prj_1',
      snapshotId: 'snp_1',
      sourceKey: 'file:packages/server/src/app.ts',
      targetKey: 'symbol:packages/core/src/db.ts#migrate',
      kind: 'calls',
      resolution: 'resolved_import',
      weight: 1,
      metadata: {},
    },
  ],
  aggregatedEdges: [
    {
      sourceCategory: 'category:packages/server',
      targetCategory: 'category:packages/core',
      kind: 'imports',
      weight: 1,
    },
  ],
};

describe('@devatlas/web 3D graph layout', () => {
  it('aggregates edges to category cluster nodes when categories are collapsed, and expands cleanly', () => {
    const collapsed = computeVisible3DGraph(mockGraph, {
      expandedCategories: new Set(),
      expandedFiles: new Set(),
      allowedEdgeKinds: new Set(['imports', 'calls']),
    });

    expect(collapsed.nodes).toHaveLength(2);
    expect(collapsed.edges).toHaveLength(2); // imports + calls aggregated between the 2 categories
    expect(collapsed.edges.every((e) => e.isAggregated)).toBe(true);

    const expanded = computeVisible3DGraph(mockGraph, {
      expandedCategories: new Set(['category:packages/core', 'category:packages/server']),
      expandedFiles: new Set(['file:packages/core/src/db.ts']),
      allowedEdgeKinds: new Set(['imports', 'calls']),
    });

    expect(expanded.halos).toHaveLength(2);
    expect(expanded.nodeMap.has('file:packages/core/src/db.ts')).toBe(true);
    expect(expanded.nodeMap.has('symbol:packages/core/src/db.ts#migrate')).toBe(true);

    const focus = computeFocusNeighborhood(expanded.edges, 'file:packages/server/src/app.ts', 1);
    expect(focus.nodeKeys.has('file:packages/core/src/db.ts')).toBe(true);
    expect(focus.nodeKeys.has('symbol:packages/core/src/db.ts#migrate')).toBe(true);
  });

  it('supports all 4 design variants (legacy, cosmic, architecture, cluster) and hides auxiliary code by default', () => {
    const graphWithAux: CodeGraph = {
      ...mockGraph,
      nodes: [
        ...mockGraph.nodes,
        {
          id: 'n6',
          projectId: 'prj_1',
          snapshotId: 'snp_1',
          canonicalKey: 'category:tests',
          kind: 'category',
          name: 'tests',
          filePath: null,
          parentKey: null,
          categoryKey: 'category:tests',
          language: null,
          startLine: null,
          endLine: null,
          signature: null,
          exported: false,
          contentHash: null,
          metadata: { isAuxiliaryOnly: true },
        },
        {
          id: 'n7',
          projectId: 'prj_1',
          snapshotId: 'snp_1',
          canonicalKey: 'file:tests/app.test.ts',
          kind: 'file',
          name: 'app.test.ts',
          filePath: 'tests/app.test.ts',
          parentKey: 'category:tests',
          categoryKey: 'category:tests',
          language: 'typescript',
          startLine: 1,
          endLine: 5,
          signature: null,
          exported: false,
          contentHash: 'h7',
          metadata: { fileClass: 'auxiliary_code', isAuxiliary: true },
        },
      ],
    };

    // 기본(showAuxiliary=false)에서는 보조 코드 카테고리/파일 숨김
    const hiddenAux = computeVisible3DGraph(graphWithAux, {
      expandedCategories: new Set(['category:packages/core', 'category:tests']),
      expandedFiles: new Set(),
      allowedEdgeKinds: new Set(['imports', 'calls']),
      designVariant: 'architecture',
      showAuxiliary: false,
    });
    expect(hiddenAux.auxiliaryHiddenCount).toBe(1);
    expect(hiddenAux.nodeMap.has('category:tests')).toBe(false);
    expect(hiddenAux.nodeMap.has('file:tests/app.test.ts')).toBe(false);

    // 필터 활성화(showAuxiliary=true) 시 보조 코드 표시
    const shownAux = computeVisible3DGraph(graphWithAux, {
      expandedCategories: new Set(['category:packages/core', 'category:tests']),
      expandedFiles: new Set(),
      allowedEdgeKinds: new Set(['imports', 'calls']),
      designVariant: 'architecture',
      showAuxiliary: true,
    });
    expect(shownAux.auxiliaryHiddenCount).toBe(0);
    expect(shownAux.nodeMap.has('file:tests/app.test.ts')).toBe(true);

    // 4종 시안 모두 유효한 유한 3D 좌표와 엣지를 생성
    for (const variant of ['legacy', 'cosmic', 'architecture', 'cluster'] as const) {
      const res = computeVisible3DGraph(mockGraph, {
        expandedCategories: new Set(['category:packages/core']),
        expandedFiles: new Set(['file:packages/core/src/db.ts']),
        allowedEdgeKinds: new Set(['imports', 'calls']),
        designVariant: variant,
      });
      expect(res.nodes.length).toBeGreaterThanOrEqual(4);
      expect(res.edges.length).toBeGreaterThanOrEqual(1);
      for (const n of res.nodes) {
        expect(Number.isFinite(n.x)).toBe(true);
        expect(Number.isFinite(n.y)).toBe(true);
        expect(Number.isFinite(n.z)).toBe(true);
      }
    }
  });
});
