import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { analyzeCodebase } from '../src/index.js';

const tempDirs: string[] = [];

function createFixture(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-analyzer-fix-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup issues
    }
  }
});

describe('@devatlas/analyzer static analysis', () => {
  it('analyzes TypeScript files, classes, functions, imports, inheritance, and static calls accurately', async () => {
    const root = createFixture({
      '.gitignore': 'ignored_dir/\n*.tmp\n',
      'ignored_dir/skip.ts': 'export const skip = 1;',
      'src/core/base.ts': [
        'export interface Runnable { run(): void; }',
        'export class BaseEngine {',
        '  helper(): number { return 42; }',
        '}',
        'export function formatResult(v: number): string { return String(v); }',
      ].join('\r\n'),
      'src/feature/service.ts': [
        "import { BaseEngine, formatResult, type Runnable } from '../core/base.js';",
        'export class FeatureService extends BaseEngine implements Runnable {',
        '  run(): void {',
        '    const x = this.compute();',
        '    formatResult(x);',
        '  }',
        '  compute(): number {',
        '    return 10;',
        '  }',
        '}',
      ].join('\n'),
    });

    const result = await analyzeCodebase(root);

    // .gitignore 준수 확인
    expect(result.nodes.some((n) => n.filePath?.includes('ignored_dir'))).toBe(false);

    // POSIX 경로 정규화 확인
    for (const node of result.nodes) {
      expect(node.canonicalKey.includes('\\')).toBe(false);
      if (node.filePath) expect(node.filePath.includes('\\')).toBe(false);
    }

    // 카테고리 그룹화 확인
    const categoryKeys = result.nodes.filter((n) => n.kind === 'category').map((n) => n.canonicalKey);
    expect(categoryKeys).toContain('category:src/core');
    expect(categoryKeys).toContain('category:src/feature');

    // 심볼 추출 확인
    const nodeKeys = new Set(result.nodes.map((n) => n.canonicalKey));
    expect(nodeKeys.has('file:src/core/base.ts')).toBe(true);
    expect(nodeKeys.has('symbol:src/core/base.ts#BaseEngine')).toBe(true);
    expect(nodeKeys.has('symbol:src/core/base.ts#formatResult')).toBe(true);
    expect(nodeKeys.has('symbol:src/feature/service.ts#FeatureService.run')).toBe(true);

    // import 엣지 확인
    expect(
      result.edges.some(
        (e) =>
          e.kind === 'imports' &&
          e.sourceKey === 'file:src/feature/service.ts' &&
          e.targetKey === 'file:src/core/base.ts',
      ),
    ).toBe(true);

    // extends / implements 확인
    expect(
      result.edges.some(
        (e) =>
          e.kind === 'extends' &&
          e.sourceKey === 'symbol:src/feature/service.ts#FeatureService' &&
          e.targetKey === 'symbol:src/core/base.ts#BaseEngine',
      ),
    ).toBe(true);
    expect(
      result.edges.some(
        (e) =>
          e.kind === 'implements' &&
          e.sourceKey === 'symbol:src/feature/service.ts#FeatureService' &&
          e.targetKey === 'symbol:src/core/base.ts#Runnable',
      ),
    ).toBe(true);

    // 정적 함수 호출 확인 (this.compute() 및 imported formatResult())
    expect(
      result.edges.some(
        (e) =>
          e.kind === 'calls' &&
          e.sourceKey === 'symbol:src/feature/service.ts#FeatureService.run' &&
          e.targetKey === 'symbol:src/feature/service.ts#FeatureService.compute',
      ),
    ).toBe(true);
    expect(
      result.edges.some(
        (e) =>
          e.kind === 'calls' &&
          e.sourceKey === 'symbol:src/feature/service.ts#FeatureService.run' &&
          e.targetKey === 'symbol:src/core/base.ts#formatResult',
      ),
    ).toBe(true);
  });

  it('analyzes Python modules, classes, functions, imports, inheritance, and static calls', async () => {
    const root = createFixture({
      'src/ml/utils.py': [
        'def normalize(value):',
        '    return value / 2.0',
        '',
        'class BaseModel:',
        '    def score(self):',
        '        return 1',
      ].join('\n'),
      'src/ml/pipeline.py': [
        'from .utils import BaseModel, normalize',
        '',
        'class PipelineModel(BaseModel):',
        '    def run(self, x):',
        '        val = self.prepare(x)',
        '        return normalize(val)',
        '',
        '    def prepare(self, x):',
        '        return x + 1',
      ].join('\n'),
    });

    const result = await analyzeCodebase(root);
    const nodeKeys = new Set(result.nodes.map((n) => n.canonicalKey));

    expect(nodeKeys.has('file:src/ml/utils.py')).toBe(true);
    expect(nodeKeys.has('file:src/ml/pipeline.py')).toBe(true);
    expect(nodeKeys.has('symbol:src/ml/utils.py#normalize')).toBe(true);
    expect(nodeKeys.has('symbol:src/ml/pipeline.py#PipelineModel')).toBe(true);
    expect(nodeKeys.has('symbol:src/ml/pipeline.py#PipelineModel.run')).toBe(true);

    expect(
      result.edges.some(
        (e) =>
          e.kind === 'imports' &&
          e.sourceKey === 'file:src/ml/pipeline.py' &&
          e.targetKey === 'file:src/ml/utils.py',
      ),
    ).toBe(true);

    // tree-sitter WASM이 동작할 경우 상속 및 정적 호출까지 확인
    const pyMeta = result.nodes.find((n) => n.canonicalKey === 'file:src/ml/pipeline.py')?.metadata;
    if (pyMeta?.parser === 'tree-sitter-wasm') {
      expect(
        result.edges.some(
          (e) =>
            e.kind === 'extends' &&
            e.sourceKey === 'symbol:src/ml/pipeline.py#PipelineModel' &&
            e.targetKey === 'symbol:src/ml/utils.py#BaseModel',
        ),
      ).toBe(true);
      expect(
        result.edges.some(
          (e) =>
            e.kind === 'calls' &&
            e.sourceKey === 'symbol:src/ml/pipeline.py#PipelineModel.run' &&
            e.targetKey === 'symbol:src/ml/utils.py#normalize',
        ),
      ).toBe(true);
    }
  });
});
