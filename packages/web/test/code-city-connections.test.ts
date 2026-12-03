import { describe, expect, it } from 'vitest';
import type { CodeEdge, PersistedBuilding } from '@devatlas/shared';
import {
  findCityRoadPath,
  resolveCodeCityConnections,
  toFileCanonicalKey,
  type CodeBuildingSpot,
  type CodeCityLayout,
} from '../src/features/world-map/code-city.js';

function makeBuilding(id: string, filePath: string): PersistedBuilding {
  return {
    id,
    canonicalKey: `file:${filePath}`,
    name: filePath.split('/').at(-1) ?? filePath,
    filePath,
    language: 'typescript',
    lineCount: 100,
    symbolCount: 5,
    level: 2,
    isAuxiliary: false,
    x: 0,
    z: 0,
    footprint: 1,
    height: 2,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

function makeEdge(id: string, sourceKey: string, targetKey: string, kind: CodeEdge['kind'] = 'imports'): CodeEdge {
  return {
    id,
    projectId: 'prj_1',
    snapshotId: 'snp_1',
    sourceKey,
    targetKey,
    kind,
    resolution: 'resolved',
    weight: 1,
    metadata: {},
  };
}

describe('세계지도 코드 도시 건물 연결 및 노란 길 경로 탐색', () => {
  it('심볼/파일 키를 파일 canonicalKey로 정규화한다', () => {
    expect(toFileCanonicalKey('file:src/app.ts')).toBe('file:src/app.ts');
    expect(toFileCanonicalKey('symbol:src/app.ts#render')).toBe('file:src/app.ts');
    expect(toFileCanonicalKey('category:src')).toBeNull();
  });

  it('단일 건물과 그룹 건물 간의 참조·피참조 관계를 방향과 함께 추출한다', () => {
    const fileA = makeBuilding('b1', 'src/app.ts');
    const fileB = makeBuilding('b2', 'src/api.ts');
    const fileC = makeBuilding('b3', 'src/util/a.ts');
    const fileD = makeBuilding('b4', 'src/util/b.ts');

    const spotA: CodeBuildingSpot = {
      kind: 'file',
      building: fileA,
      districtKey: 'd1',
      tileKey: '0,0',
      model: 'commercial/building-c',
      x: 0,
      z: 0,
      base: 0.3,
      rotY: 0,
      width: 0.34,
      heightMul: 1,
    };
    const spotB: CodeBuildingSpot = {
      kind: 'file',
      building: fileB,
      districtKey: 'd2',
      tileKey: '2,0',
      model: 'commercial/building-k',
      x: 2,
      z: 0,
      base: 0.3,
      rotY: 0,
      width: 0.34,
      heightMul: 1,
    };
    const spotGroup: CodeBuildingSpot = {
      kind: 'group',
      name: 'util',
      files: [fileC, fileD],
      districtKey: 'd3',
      tileKey: '0,2',
      model: 'commercial/building-k',
      x: 0,
      z: 2,
      base: 0.3,
      rotY: 0,
      width: 0.34,
      heightMul: 1,
    };

    const layout: CodeCityLayout = {
      districts: [],
      buildings: [spotA, spotB, spotGroup],
      libraries: [],
      streets: [],
      roadGraph: new Map([
        ['0,0', { key: '0,0', x: 0, z: 0, y: 0.3, neighbors: [{ key: '1,0', cost: 1 }, { key: '0,1', cost: 5 }] }],
        ['1,0', { key: '1,0', x: 1, z: 0, y: 0.3, neighbors: [{ key: '0,0', cost: 1 }, { key: '2,0', cost: 1 }] }],
        ['2,0', { key: '2,0', x: 2, z: 0, y: 0.3, neighbors: [{ key: '1,0', cost: 1 }] }],
        ['0,1', { key: '0,1', x: 0, z: 1, y: 0.3, neighbors: [{ key: '0,0', cost: 5 }, { key: '0,2', cost: 1 }] }],
        ['0,2', { key: '0,2', x: 0, z: 2, y: 0.3, neighbors: [{ key: '0,1', cost: 1 }] }],
      ]),
      center: { x: 1, z: 1, top: 0.3 },
      radius: 3,
    };

    const edges: CodeEdge[] = [
      makeEdge('e1', 'file:src/app.ts', 'file:src/api.ts', 'imports'),
      makeEdge('e2', 'symbol:src/api.ts#callBack', 'symbol:src/app.ts#handle', 'calls'),
      makeEdge('e3', 'file:src/util/a.ts', 'file:src/app.ts', 'imports'),
      makeEdge('e4', 'category:src', 'file:src/app.ts', 'contains'),
    ];

    const connections = resolveCodeCityConnections(layout, edges, spotA);
    expect(connections).toHaveLength(2);
    expect(connections[0]?.target).toBe(spotB);
    expect(connections[0]?.direction).toBe('both');
    expect(connections[0]?.kinds).toEqual(['imports', 'calls']);
    expect(connections[1]?.target).toBe(spotGroup);
    expect(connections[1]?.direction).toBe('in');
    expect(connections[1]?.files[0]?.filePath).toBe('src/util/a.ts');

    // 도로 그래프를 따라 최단 경로를 계산한다
    const path = findCityRoadPath(layout, spotA, spotB);
    expect(path.map((p) => [p.x, p.z])).toEqual([[0, 0], [1, 0], [2, 0]]);
  });
});
