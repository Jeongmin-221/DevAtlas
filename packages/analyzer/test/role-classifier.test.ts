import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readCodeFeatures, readCodeRoleAssessment } from '@devatlas/shared';
import { analyzeCodebase } from '../src/index.js';

const tempDirs: string[] = [];
function fixture(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-role-fix-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const PROJECT = {
  'package.json': JSON.stringify({ name: 'shop', main: 'dist/server.js' }),
  'src/server.ts': [
    "import Fastify from 'fastify';",
    "import { registerAuthRoutes } from './http/auth-routes';",
    'const app = Fastify();',
    'registerAuthRoutes(app);',
    'app.listen({ port: 3000 });',
  ].join('\n'),
  'src/http/auth-routes.ts': [
    "import { login } from '../domain/auth-service';",
    'export function registerAuthRoutes(app: any) {',
    "  app.post('/api/login', async (req: any) => login(req.body.email, req.body.password));",
    '}',
  ].join('\n'),
  'src/domain/auth-service.ts': [
    "import { findUser, saveSession } from '../storage/user-store';",
    'export async function login(email: string, password: string) {',
    '  const user = findUser(email);',
    '  if (!user) throw new Error("no user");',
    '  return saveSession(user.id);',
    '}',
    'export function verify(token: string) { return token.length > 0; }',
  ].join('\n'),
  'src/storage/user-store.ts': [
    "import Database from 'better-sqlite3';",
    "const db = new Database('app.db');",
    "export function findUser(email: string) { return db.prepare('SELECT * FROM users WHERE email = ?').get(email); }",
    "export function saveSession(id: string) { return db.prepare('INSERT INTO sessions (user_id) VALUES (?)').run(id); }",
  ].join('\n'),
  'web/main.tsx': [
    "import { createRoot } from 'react-dom/client';",
    "import { LoginPage } from './login-page';",
    "createRoot(document.getElementById('root')!).render(<LoginPage />);",
  ].join('\n'),
  'web/login-page.tsx': [
    "import { useState } from 'react';",
    'export function LoginPage() {',
    "  const [email] = useState('');",
    "  const submit = () => fetch('/api/login', { method: 'POST', body: JSON.stringify({ email }) });",
    '  return <form onSubmit={submit}><input value={email} /></form>;',
    '}',
  ].join('\n'),
  'tests/auth-service.test.ts': [
    "import { describe, it, expect } from 'vitest';",
    "import { verify } from '../src/domain/auth-service';",
    "describe('auth', () => { it('verifies', () => { expect(verify('x')).toBe(true); }); });",
  ].join('\n'),
  'src/shared/types.ts': 'export interface User { id: string; email: string }\nexport type Id = string;\n',
  'src/misc/blob.ts': 'const x = 1;\n',
};

describe('static role and feature classification', () => {
  it('assigns roles with evidence and confidence from AST, imports, endpoints and DB access', async () => {
    const result = await analyzeCodebase(fixture(PROJECT));
    const role = (p: string) => readCodeRoleAssessment(result.nodes.find((n) => n.kind === 'file' && n.filePath === p)?.metadata);

    expect(role('src/server.ts')?.role).toBe('entry');
    expect(role('web/main.tsx')?.role).toBe('entry');
    expect(role('web/login-page.tsx')?.role).toBe('ui');
    expect(role('src/http/auth-routes.ts')?.role).toBe('service');
    expect(role('src/domain/auth-service.ts')?.role).toBe('service');
    expect(role('src/storage/user-store.ts')?.role).toBe('data');
    expect(role('tests/auth-service.test.ts')?.role).toBe('test');
    expect(role('src/shared/types.ts')?.role).toBe('config');

    const store = role('src/storage/user-store.ts')!;
    expect(store.confidence).toBeGreaterThan(0.6);
    expect(store.evidence.map((e) => e.text).join(' ')).toMatch(/better-sqlite3/);
    expect(role('src/http/auth-routes.ts')!.evidence.map((e) => e.text).join(' ')).toMatch(/POST \/api\/login/);
  });

  it('does not force a role when evidence is thin', async () => {
    const result = await analyzeCodebase(fixture(PROJECT));
    const blob = readCodeRoleAssessment(result.nodes.find((n) => n.filePath === 'src/misc/blob.ts' && n.kind === 'file')?.metadata);
    expect(blob?.role === null || (blob?.confidence ?? 0) < 0.5).toBe(true);
  });

  it('links an API request to its endpoint as an inferred edge and groups the login feature across roles', async () => {
    const result = await analyzeCodebase(fixture(PROJECT));
    const api = result.edges.filter((e) => e.kind === 'depends_on' && e.metadata?.flow === 'api');
    expect(api).toHaveLength(1);
    expect(api[0]).toMatchObject({ resolution: 'heuristic', metadata: { request: 'POST /api/login', route: 'POST /api/login' } });
    expect(api[0]!.sourceKey).toContain('web/login-page.tsx');
    expect(api[0]!.targetKey).toContain('src/http/auth-routes.ts');

    const features = (p: string) => readCodeFeatures(result.nodes.find((n) => n.kind === 'file' && n.filePath === p)?.metadata).map((f) => f.key);
    for (const p of ['web/login-page.tsx', 'src/http/auth-routes.ts', 'src/domain/auth-service.ts', 'tests/auth-service.test.ts']) {
      expect(features(p)).toContain('auth');
    }
    expect(result.stats.codeFeatures?.find((f) => f.key === 'auth')?.fileCount).toBeGreaterThanOrEqual(4);

    const call = result.edges.find((e) => e.kind === 'calls' && e.targetKey.endsWith('#findUser'));
    expect(call?.metadata).toMatchObject({ args: ['email'] });
  });
});
