import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeProject } from '../src/analyzer.js';
import { openDb } from '../src/db.js';
import { Store } from '../src/store.js';

// dist/test -> repo root
const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../test/fixtures/sample');

test('analyzer extracts symbols and statically resolvable relations only', () => {
  const { nodes, edges } = analyzeProject(fixture);
  const kind = (qn: string) => nodes.find((n) => n.qualifiedName === qn)?.kind;
  assert.equal(kind('src/App.tsx#App'), 'component');
  assert.equal(kind('src/App.tsx#Button'), 'component');
  assert.equal(kind('src/App.tsx#Panel'), 'component');
  assert.equal(kind('src/math.ts#add'), 'function');
  assert.equal(kind('src/math.ts#Calc.plus'), 'method');
  assert.equal(nodes.find((n) => n.qualifiedName === 'src/math.ts#mul')?.exported, true);

  const has = (k: string, s: string, t: string) => edges.some((e) => e.kind === k && e.source === s && e.target === t);
  assert.ok(has('imports', 'src/App.tsx', 'src/math.ts'));
  assert.ok(has('imports', 'src/App.tsx', 'module:react'));
  assert.ok(has('imports', 'src/lazy.js', 'src/math.ts'), 'dynamic import() with literal');
  assert.ok(has('calls', 'src/App.tsx#App', 'src/math.ts#add'));
  assert.ok(has('calls', 'src/App.tsx#App', 'src/math.ts#Calc'), 'new Calc()');
  assert.ok(has('calls', 'src/App.tsx#App', 'src/math.ts#Calc.plus'));
  assert.ok(has('calls', 'src/math.ts#Calc.plus', 'src/math.ts#add'));
  assert.ok(has('renders', 'src/App.tsx#App', 'src/App.tsx#Button'));
  assert.ok(has('renders', 'src/App.tsx#Panel', 'src/App.tsx#Button'));
  assert.equal(edges.find((e) => e.kind === 'calls' && e.source === 'src/App.tsx#App' && e.target === 'src/math.ts#add')?.count, 2);
  assert.ok(!has('calls', 'src/App.tsx#App', 'src/math.ts#mul'), 'dynamic calls must not be guessed');
});

test('analysis persists across DB reopen and is queryable', () => {
  const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-')), 'test.db');
  let db = openDb(dbFile);
  const p = new Store(db).registerProject(fixture, 'sample');
  new Store(db).analyze(p.id);
  db.close();

  db = openDb(dbFile);
  const store = new Store(db);
  assert.equal(store.findProject(path.join(fixture, 'src'))?.id, p.id, 'lookup by inner path');
  const [add] = store.searchSymbols(p.id, 'add', { kinds: ['function'] });
  assert.equal(add.qualifiedName, 'src/math.ts#add');
  const callers = store.callHierarchy(add.id, 'callers', 2).map((l) => l.to.qualifiedName);
  assert.ok(callers.includes('src/App.tsx#App') && callers.includes('src/math.ts#Calc.plus'));
  db.close();
});
