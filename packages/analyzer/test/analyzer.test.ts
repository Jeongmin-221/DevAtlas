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
  it('anchors TypeScript documentation, branch, call, return and exception facts to source lines', async () => {
    const root = createFixture({
      'src/run.ts': [
        '/** Loads the requested project. */',
        'export async function load(input: string) {',
        '  if (!input) throw new Error("private input value");',
        '  const project = await repo.find(input);',
        '  const callback = () => hiddenCall();',
        '  app.get("/projects/:id", callback);',
        '  return { project, ok: true };',
        '}',
      ].join('\n'),
    });
    const result = await analyzeCodebase(root);
    const overview = result.nodes.find((node) => node.name === 'load')?.metadata?.codeOverview;
    expect(overview).toMatchObject({
      documentation: { text: 'Loads the requested project.', line: 1 },
      facts: expect.arrayContaining([
        { kind: 'branch', text: '!input', line: 3 },
        { kind: 'throw', text: 'Error', line: 3 },
        { kind: 'await', text: 'repo.find()', line: 4 },
        { kind: 'route', text: 'GET /projects/:id', line: 6 },
        { kind: 'return', text: '객체 { project, ok }', line: 7 },
      ]),
    });
    expect(JSON.stringify(overview)).not.toMatch(/hiddenCall|private input value/);
    expect(overview).not.toMatchObject({ facts: expect.arrayContaining([{ kind: 'call', text: 'repo.find()', line: 4 }]) });
  });

  it('keeps Python docstrings and execution facts scoped to their declaration', async () => {
    const root = createFixture({
      'src/load.py': [
        '"""Project reader module."""',
        'async def load(item):',
        '    """Read a project from storage."""',
        '    if item is not None:',
        '        return await repo.fetch(item)',
        '    def nested():',
        '        return hidden_call()',
        '    raise ValueError("private input value")',
      ].join('\n'),
    });
    const result = await analyzeCodebase(root);
    const file = result.nodes.find((node) => node.canonicalKey === 'file:src/load.py');
    const overview = result.nodes.find((node) => node.name === 'load')?.metadata?.codeOverview;
    expect(file?.metadata?.codeOverview).toEqual({ documentation: { text: 'Project reader module.', line: 1 }, facts: [] });
    expect(overview).toMatchObject({
      documentation: { text: 'Read a project from storage.', line: 3 },
      facts: expect.arrayContaining([
        { kind: 'branch', text: 'item is not None', line: 4 },
        { kind: 'await', text: 'repo.fetch()', line: 5 },
        { kind: 'return', text: 'await repo.fetch()', line: 5 },
        { kind: 'throw', text: 'ValueError()', line: 8 },
      ]),
    });
    expect(JSON.stringify(overview)).not.toMatch(/hidden_call|private input value/);
  });

  it('analyzes TypeScript files, classes, functions, imports, inheritance, and static calls accurately', async () => {
    const root = createFixture({
      '.gitignore': 'ignored_dir/\n*.tmp\n',
      'ignored_dir/skip.ts': 'export const skip = 1;',
      '.claude/settings.json': '{"mode":"auto"}',
      '.agents/skills/helper/SKILL.md': '# skill',
      'docs/architecture.md': '# docs',
      'AGENTS.md': '# agent instructions',
      'CLAUDE.md': '# claude instructions',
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

    // .gitignore 및 개발 문서는 기본 코드 그래프에서 제외되되, 문서는 별도 수집되어야 함
    expect(result.nodes.some((n) => n.filePath?.includes('ignored_dir'))).toBe(false);
    expect(result.nodes.some((n) => n.filePath === 'docs/architecture.md')).toBe(false);
    expect(result.nodes.some((n) => n.filePath === 'AGENTS.md' || n.filePath === 'CLAUDE.md')).toBe(false);
    expect(result.documents.some((d) => d.sourcePath === 'docs/architecture.md')).toBe(true);
    expect(result.documents.some((d) => d.sourcePath === 'AGENTS.md' && d.docCategory === 'dev_rules')).toBe(true);
    expect(result.documents.some((d) => d.sourcePath === 'CLAUDE.md' && d.docCategory === 'dev_rules')).toBe(true);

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

  it('classifies executable code, auxiliary code, development docs, resources, sensitive files, and docs code examples', async () => {
    const root = createFixture({
      'src/app/main.ts': 'export function startApp() { return true; }',
      'src/app/main.test.ts': 'export const testCase = 1;',
      'scripts/deploy.ts': 'export const deploy = () => {};',
      'package.json': '{"name":"sample"}',
      '.env': 'SECRET_TOKEN=super-secret',
      'assets/hero.png': 'fake-png-bytes',
      'assets/tower.glb': 'fake-glb-bytes',
      'README.md': '# Sample Project\n프로젝트 개요 설명입니다.',
      'docs/prd-v1.md': '# Phase 1 기획 및 요구사항\n핵심 기능 명세입니다.',
      'docs/system-architecture.md': '# 시스템 아키텍처 설계\n모듈 구조입니다.',
      'docs/adr/001-sqlite.md': '# ADR-001 SQLite 채택\n기술적 의사결정 기록입니다.',
      'docs/qa-checklist.md': '# QA 테스트 결과\n검증 기록입니다.',
      'docs/work-report-2026.md': '# 작업 결과 보고서\n완료 요약입니다.',
      'docs/misc-memo.md': '# 잡담\n분류 불확실 메모입니다.',
      'docs/examples/demo.ts': 'export function runDemoExample() { return 123; }',
    });

    const result = await analyzeCodebase(root);
    const nodeByKey = new Map(result.nodes.map((n) => [n.canonicalKey, n]));
    const docByPath = new Map(result.documents.map((d) => [d.sourcePath, d]));

    // 실행 코드
    expect(nodeByKey.get('file:src/app/main.ts')?.metadata?.fileClass).toBe('executable_code');
    // docs 내부의 실행 가능한 예제 코드는 폴더명만으로 문서 취급하지 않고 실행 코드로 분류
    expect(nodeByKey.get('file:docs/examples/demo.ts')?.metadata?.fileClass).toBe('executable_code');
    expect(docByPath.has('docs/examples/demo.ts')).toBe(false);

    // 보조 코드 및 설정
    expect(nodeByKey.get('file:src/app/main.test.ts')?.metadata?.fileClass).toBe('auxiliary_code');
    expect(nodeByKey.get('file:scripts/deploy.ts')?.metadata?.fileClass).toBe('auxiliary_code');
    expect(nodeByKey.get('file:package.json')?.metadata?.fileClass).toBe('auxiliary_code');

    // 민감 파일 및 리소스는 그래프·문서 양쪽 모두 제외
    expect(nodeByKey.has('file:.env')).toBe(false);
    expect(docByPath.has('.env')).toBe(false);
    expect(nodeByKey.has('file:assets/hero.png')).toBe(false);
    expect(nodeByKey.has('file:assets/tower.glb')).toBe(false);
    expect(result.stats.classification.resourcesSkipped).toBeGreaterThanOrEqual(2);

    // 개발 문서는 코드 그래프에서 제외되고 8개 분류로 자동 수집
    expect(nodeByKey.has('file:README.md')).toBe(false);
    expect(nodeByKey.has('file:docs/prd-v1.md')).toBe(false);
    expect(docByPath.get('README.md')?.docCategory).toBe('project_overview');
    expect(docByPath.get('docs/prd-v1.md')?.docCategory).toBe('planning_requirements');
    expect(docByPath.get('docs/system-architecture.md')?.docCategory).toBe('technical_design');
    expect(docByPath.get('docs/adr/001-sqlite.md')?.docCategory).toBe('technical_decision');
    expect(docByPath.get('docs/qa-checklist.md')?.docCategory).toBe('qa_test_record');
    expect(docByPath.get('docs/work-report-2026.md')?.docCategory).toBe('work_report');
    expect(docByPath.get('docs/misc-memo.md')?.docCategory).toBe('other_doc');
  });
});


describe('recursive Python relationships', () => {
  it('keeps function and method self calls and mutual recursion', async () => {
    const root = createFixture({'recur.py': [
      'def recur(n):', '    return recur(n - 1) if n else 0',
      'def left(n):', '    return right(n - 1) if n else 0',
      'def right(n):', '    return left(n - 1) if n else 0',
      'class Worker:', '    def run(self, n):', '        return self.run(n - 1) if n else 0',
    ].join('\n')});
    const result=await analyzeCodebase(root);
    const calls=result.edges.filter(e=>e.kind==='calls');
    for(const name of ['recur','Worker.run']) {
      const node=result.nodes.find(n=>n.name===name || n.canonicalKey===`symbol:recur.py#${name}`)!;
      expect(node).toBeDefined();
      expect(calls.some(e=>e.sourceKey===node.canonicalKey && e.targetKey===node.canonicalKey)).toBe(true);
    }
    const left=result.nodes.find(n=>n.name==='left')!,right=result.nodes.find(n=>n.name==='right')!;
    expect(calls.some(e=>e.sourceKey===left.canonicalKey&&e.targetKey===right.canonicalKey)).toBe(true);
    expect(calls.some(e=>e.sourceKey===right.canonicalKey&&e.targetKey===left.canonicalKey)).toBe(true);
  });
});
