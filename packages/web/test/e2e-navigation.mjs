import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCoreContext } from '../../core/dist/index.js';
import { createServerApp } from '../../server/dist/app.js';

const CHROME_BIN =
  process.env.DEVATLAS_CHROME_BIN ??
  '/home/jeongmin/.cache/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell';
const WEB_DIST = path.resolve(import.meta.dirname, '..', 'dist');

async function launchChrome(profileDir) {
  const debugPort = 20222 + Math.floor(Math.random() * 2000);
  const chrome = spawn(
    CHROME_BIN,
    [
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      '--window-size=1280,820',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  let wsUrl = null;
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      if (res.ok) {
        const targets = await res.json();
        const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!wsUrl) {
    chrome.kill('SIGKILL');
    throw new Error('Headless Chromium CDP did not become ready');
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let msgId = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });

  const cdp = (method, params = {}) => {
    const id = ++msgId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  };

  await cdp('Page.enable');
  await cdp('Runtime.enable');

  const evalJs = async (body) => {
    const res = await cdp('Runtime.evaluate', {
      expression: `(() => { ${body} })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Browser eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  };

  const waitFor = async (predicateJs, label, timeoutMs = 8000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const ok = await evalJs(predicateJs);
      if (ok) return;
      await new Promise((r) => setTimeout(r, 120));
    }
    const url = await evalJs('return window.location.pathname + window.location.search');
    const text = await evalJs('return document.body.innerText.slice(0, 300)');
    throw new Error(`Timed out waiting for [${label}] at ${url}. Body: ${text}`);
  };

  const goto = async (url) => {
    await cdp('Page.navigate', { url });
    await new Promise((r) => setTimeout(r, 700));
  };

  const close = async () => {
    ws.close();
    const exited = new Promise((resolve) => chrome.once('close', resolve));
    chrome.kill('SIGKILL');
    await Promise.race([exited, new Promise((r) => setTimeout(r, 1500))]);
  };

  return { cdp, evalJs, waitFor, goto, close };
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-nav-e2e-'));
  const repo1 = fs.realpathSync(fs.mkdirSync(path.join(tmpDir, 'devatlas'), { recursive: true }));
  const repo2 = fs.realpathSync(fs.mkdirSync(path.join(tmpDir, 'blog'), { recursive: true }));

  const core = createCoreContext({
    authMode: 'disabled',
    deviceAuthEnabled: false,
    dataDir: tmpDir,
    dbPath: path.join(tmpDir, 'nav.db'),
    artifactsDir: path.join(tmpDir, 'artifacts'),
  });
  const p1 = core.projects.create({ name: 'DevAtlas', slug: 'devatlas', rootPath: repo1, sourceType: 'local' });
  const p2 = core.projects.create({ name: 'Personal Blog', slug: 'personal-blog', rootPath: repo2, sourceType: 'local' });
  const run1 = core.orchestration.createRun(p1.id, { title: '라우팅 테스트 세션', goal: 'URL 라우팅 회귀 테스트' });
  core.wiki.upsertPage(p1.id, {
    slug: 'architecture',
    category: 'architecture',
    title: '아키텍처 설계',
    status: 'published',
    blocks: [{ blockType: 'prose', heading: '개요', contentMd: 'URL 라우팅 구조 설명', provenance: 'human_verified', sourceKeys: [] }],
  });
  const kn1 = core.knowledge.create(p1.id, {
    type: 'decision',
    docCategory: 'technical_design',
    title: 'History API 채택 결정',
    summary: '네이티브 History API 기반 SPA 라우팅',
    contentMd: '상세 내용입니다.',
    tags: ['routing'],
  });

  const app = await createServerApp(core, {
    webDistDir: WEB_DIST,
    workspaceRunner: {
      roots: new Set([repo1, repo2]),
      tools: ['Codex', 'Antigravity'],
      run: async () => ({ summary: 'ok', patch: '', baseCommit: 'abcd', patchTruncated: false }),
    },
  });
  const baseUrl = (await app.listen({ port: 0, host: '127.0.0.1' })).replace(/\/$/, '');

  // Second server with deviceAuthEnabled = true to verify direct URL auth gate
  const authDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devatlas-nav-auth-'));
  const authCore = createCoreContext({
    authMode: 'disabled',
    deviceAuthEnabled: true,
    dataDir: authDir,
    dbPath: path.join(authDir, 'auth.db'),
    artifactsDir: path.join(authDir, 'artifacts'),
  });
  authCore.projects.create({ name: 'SecretProject', slug: 'secret-proj', rootPath: repo1, sourceType: 'local' });
  const authApp = await createServerApp(authCore, { webDistDir: WEB_DIST, workspaceRunner: null });
  const authBaseUrl = (await authApp.listen({ port: 0, host: '127.0.0.1' })).replace(/\/$/, '');

  const browser = await launchChrome(path.join(tmpDir, 'chrome'));

  try {
    // 1. 초기 진입 (/) 및 SPA 무새로고침 마커 설치
    await browser.goto(`${baseUrl}/`);
    await browser.waitFor(`return Boolean(document.querySelector('button[aria-label="설정"]'))`, 'home loaded');
    await browser.evalJs('window.__spaMarker = "alive-1";');

    // 2. 연속 탐색: / -> /settings -> /settings/display -> 닫기(/) -> /headquarters -> /workspace -> 세션 클릭
    await browser.evalJs(`document.querySelector('button[aria-label="설정"]').click();`);
    await browser.waitFor(`return window.location.pathname === '/settings'`, 'settings url');

    await browser.evalJs(`
      const btn = [...document.querySelectorAll('nav[aria-label="설정 섹션"] button')].find(b => b.textContent?.includes('화면'));
      if (btn) btn.click();
    `);
    await browser.waitFor(`return window.location.pathname === '/settings/display'`, 'settings display url');

    // 브라우저 뒤로가기: /settings/display -> /settings -> /
    await browser.evalJs('window.history.back();');
    await browser.waitFor(`return window.location.pathname === '/settings'`, 'back to /settings');

    await browser.evalJs('window.history.back();');
    await browser.waitFor(
      `return window.location.pathname === '/' && !document.querySelector('div[role="dialog"][aria-label="설정"]')`,
      'back to / closes settings',
    );

    // 앞으로가기: / -> /settings
    await browser.evalJs('window.history.forward();');
    await browser.waitFor(
      `return window.location.pathname === '/settings' && Boolean(document.querySelector('div[role="dialog"][aria-label="설정"]'))`,
      'forward to /settings reopens drawer',
    );

    // SPA 페이지 리로드 없이 이동했는지 확인
    assert.equal(await browser.evalJs('return window.__spaMarker'), 'alive-1', 'SPA should not full-reload during navigation');

    // 3. 세계지도 및 중앙본부 우측 상단 '작업 지시' 버튼 -> Codex 스타일 팝업 열기 -> 세션 선택
    await browser.evalJs(`document.querySelector('button[aria-label="닫기 (Esc)"]').click();`);
    await browser.waitFor(`return window.location.pathname === '/'`, 'closed settings');

    // 세계지도(/) 우측 상단에서 바로 Codex 팝업 열기 & 닫기
    await browser.evalJs(`document.querySelector('button[aria-label="작업 지시"]')?.click();`);
    await browser.waitFor(
      `return window.location.pathname === '/workspace' && Boolean(document.querySelector('div[role="dialog"][aria-label="작업 지시"] aside[aria-label="작업공간 세션 목록"]'))`,
      'codex popup opened from world map',
    );
    await browser.evalJs(`document.querySelector('div[role="dialog"][aria-label="작업 지시"] button[aria-label="작업 지시 팝업 닫기"]')?.click();`);
    await browser.waitFor(
      `return window.location.pathname === '/' && !document.querySelector('div[role="dialog"][aria-label="작업 지시"]')`,
      'codex popup closed back to world map',
    );

    // 중앙본부(/headquarters)로 이동 후 우측 상단 '작업 지시' 버튼 클릭 -> Codex 팝업 열기
    await browser.evalJs(`
      const el = document.querySelector('.station-label');
      if (el) el.click();
    `);
    await browser.waitFor(`return window.location.pathname === '/headquarters'`, 'headquarters url');

    await browser.evalJs(`document.querySelector('button[aria-label="작업 지시"]')?.click();`);
    await browser.waitFor(
      `return window.location.pathname === '/workspace' && Boolean(document.querySelector('div[role="dialog"][aria-label="작업 지시"] aside[aria-label="작업공간 세션 목록"]'))`,
      'codex popup opened directly from headquarters',
    );

    await browser.waitFor(
      `return [...document.querySelectorAll('aside button')].some(el => el.textContent?.includes('라우팅 테스트 세션'))`,
      'workspace session listed',
    );
    await browser.evalJs(`
      const b = [...document.querySelectorAll('aside button')].find(el => el.textContent?.includes('라우팅 테스트 세션'));
      if (b) b.click();
    `);
    await browser.waitFor(
      `return window.location.pathname === '/workspace/devatlas/orchestrations/${run1.id}'`,
      'workspace session deep url',
    );
    assert.equal(await browser.evalJs('return window.__spaMarker'), 'alive-1', 'still no full reload');

    // 4. 하위 페이지에서 새로고침 유지 확인
    await browser.cdp('Page.reload');
    await new Promise((r) => setTimeout(r, 400));
    await browser.waitFor(
      `return window.location.pathname === '/workspace/devatlas/orchestrations/${run1.id}' && Boolean(document.body?.innerText?.includes('라우팅 테스트 세션'))`,
      'reload preserves workspace session',
    );

    // 5. 하위 페이지 URL 직접 접속: 위키 특정 문서, 도서관 특정 문서, 프로젝트 ID → slug 정규화
    await browser.goto(`${baseUrl}/projects/devatlas/wiki/architecture`);
    await browser.waitFor(
      `return window.location.pathname === '/projects/devatlas/wiki/architecture' && Boolean(document.body?.innerText?.includes('아키텍처 설계'))`,
      'direct wiki page url',
    );

    await browser.goto(`${baseUrl}/projects/devatlas/knowledge/items/${kn1.id}?view=list`);
    await browser.waitFor(
      `return window.location.pathname === '/projects/devatlas/knowledge/items/${kn1.id}' && Boolean(document.body?.innerText?.includes('History API 채택 결정'))`,
      'direct knowledge item url',
    );

    // 프로젝트 ID로 직접 접속 시 canonical slug URL로 정규화
    await browser.goto(`${baseUrl}/projects/${p2.id}/codebase`);
    await browser.waitFor(
      `return window.location.pathname === '/projects/personal-blog/codebase'`,
      'project id normalized to slug',
    );

    // 프로젝트 간 이동 뒤로가기 + 하위 화면에서도 우측 상단 '작업 지시' 팝업 버튼 상시 노출 확인
    await browser.goto(`${baseUrl}/projects/devatlas/codebase`);
    await browser.waitFor(
      `return window.location.pathname === '/projects/devatlas/codebase' && Boolean(document.querySelector('button[aria-label="작업 지시"]'))`,
      'project 1 codebase with global work popup button',
    );
    await browser.evalJs(`document.querySelector('button[aria-label="작업 지시"]')?.click();`);
    await browser.waitFor(
      `return window.location.pathname === '/workspace/devatlas' && Boolean(document.querySelector('div[role="dialog"][aria-label="작업 지시"]'))`,
      'codex popup opened from codebase with project context',
    );
    await browser.evalJs(`document.querySelector('div[role="dialog"][aria-label="작업 지시"] button[aria-label="작업 지시 팝업 닫기"]')?.click();`);
    await browser.waitFor(
      `return window.location.pathname === '/projects/devatlas/codebase' && !document.querySelector('div[role="dialog"][aria-label="작업 지시"]')`,
      'codex popup closed back to codebase',
    );
    await browser.goto(`${baseUrl}/projects/personal-blog/codebase`);
    await browser.waitFor(`return window.location.pathname === '/projects/personal-blog/codebase'`, 'project 2 codebase');
    await browser.evalJs('window.history.back();');
    await browser.waitFor(`return window.location.pathname === '/projects/devatlas/codebase'`, 'back to project 1 codebase');

    // 6. 잘못된 URL 및 존재하지 않는/삭제된 프로젝트 안전 처리
    await browser.goto(`${baseUrl}/this-url-does-not-exist`);
    await browser.waitFor(
      `return window.location.pathname === '/this-url-does-not-exist' && Boolean(document.body?.innerText?.includes('페이지를 찾을 수 없습니다'))`,
      'invalid url fallback view',
    );

    await browser.goto(`${baseUrl}/projects/deleted-project-xyz/codebase`);
    await browser.waitFor(
      `return window.location.pathname === '/projects/deleted-project-xyz/codebase' && Boolean(document.body?.innerText?.includes('프로젝트를 찾을 수 없습니다'))`,
      'missing project fallback view',
    );

    // 세계지도로 이동 버튼 정상 복구
    await browser.evalJs(`
      const b = [...document.querySelectorAll('button')].find(el => el.textContent?.includes('세계지도로 이동'));
      if (b) b.click();
    `);
    await browser.waitFor(`return window.location.pathname === '/'`, 'recover to home from fallback');

    // 7. 미등록 기기의 직접 URL 접근 시 기기 인증 게이트 차단 (우회 불가 + URL 보존)
    await browser.goto(`${authBaseUrl}/projects/secret-proj/codebase`);
    await browser.waitFor(
      `return window.location.pathname === '/projects/secret-proj/codebase' && !document.body?.innerText?.includes('SecretProject') && Boolean(document.body?.innerText?.includes('기기'))`,
      'unauthenticated device blocked on direct deep url',
    );

    console.log('ALL BROWSER NAVIGATION E2E CHECKS PASSED (7/7 scenarios)');
  } finally {
    await browser.close();
    await app.close();
    core.close();
    await authApp.close();
    authCore.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
    try { fs.rmSync(authDir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
