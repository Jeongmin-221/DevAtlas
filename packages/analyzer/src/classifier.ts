import path from 'node:path';
import type { DocumentCategory, FileClass } from '@devatlas/shared';

const RESOURCE_EXTENSIONS = new Set([
  // Images
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.svg', '.tif', '.tiff', '.avif', '.psd',
  // 3D Models & Textures
  '.glb', '.gltf', '.fbx', '.obj', '.mtl', '.blend', '.dae', '.stl', '.3ds', '.ktx', '.ktx2', '.dds', '.hdr', '.exr',
  // Fonts
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  // Audio & Video
  '.mp3', '.mp4', '.mov', '.avi', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.webm', '.mkv',
  // Archives & Binaries & DBs
  '.zip', '.tar', '.gz', '.7z', '.rar', '.bz2', '.xz',
  '.pdf', '.exe', '.dll', '.so', '.dylib', '.wasm', '.db', '.sqlite', '.sqlite3',
  '.apk', '.aab', '.ipa', '.jar', '.class', '.pyc', '.o', '.a', '.lib',
  '.keystore', '.jks', '.bin', '.dat',
]);

const CODE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.mts', '.cts',
  '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.go', '.rs', '.java', '.kt', '.kts',
  '.cs', '.cpp', '.cc', '.cxx', '.c', '.h', '.hpp',
  '.swift', '.rb', '.php', '.vue', '.svelte',
  '.sql', '.css', '.scss', '.less', '.html', '.htm',
  '.glsl', '.wgsl', '.vert', '.frag',
]);

const DOC_EXTENSIONS = new Set(['.md', '.mdx', '.rst', '.adoc', '.txt']);

const CONFIG_DATA_EXTENSIONS = new Set([
  '.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf',
  '.xml', '.plist', '.gradle', '.properties', '.editorconfig', '.npmrc', '.nvmrc',
  '.sh', '.bash', '.zsh', '.ps1', '.bat', '.cmd',
]);

const SENSITIVE_BASENAMES = new Set([
  '.env',
  '.env.local',
  '.env.development',
  '.env.development.local',
  '.env.production',
  '.env.production.local',
  '.env.test.local',
  'id_rsa',
  'id_ed25519',
  'id_dsa',
  'credentials.json',
  'secrets.json',
  'secrets.yaml',
  'secrets.yml',
  'service-account.json',
]);

const SENSITIVE_EXTENSIONS = new Set(['.pem', '.key', '.p12', '.pfx', '.crt', '.cer', '.jks', '.keystore']);

const DOC_DIR_SEGMENTS = new Set(['docs', 'doc', 'documentation', 'adr', 'adrs', 'rfcs', 'specs', 'reports', 'qa']);
const AGENT_META_DIR_SEGMENTS = new Set(['.claude', '.agents', '.agent', '.cursor', '.codex', '.gemini', '.windsurf', '.copilot', '.kiro']);
const TEST_DIR_SEGMENTS = new Set(['test', 'tests', '__tests__', 'e2e', 'playwright', 'cypress', 'spec', 'specs']);
const SCRIPT_TOOL_DIR_SEGMENTS = new Set(['scripts', 'script', 'tools', 'tool', 'bin', 'dev', '.github', 'ci', 'infra']);
const RESOURCE_DIR_SEGMENTS = new Set(['assets', 'fonts', 'images', 'img', 'audio', 'sounds', 'models', 'textures']);

const KNOWN_DEV_DOC_BASENAMES = new Set([
  'readme.md',
  'agents.md',
  'claude.md',
  'gemini.md',
  'codex.md',
  'contributing.md',
  'changelog.md',
  'architecture.md',
  'design.md',
  'prd.md',
  'spec.md',
  'roadmap.md',
  'security.md',
  'todo.md',
]);

const AUXILIARY_CONFIG_BASENAMES = new Set([
  'package.json',
  'tsconfig.json',
  'jsconfig.json',
  'dockerfile',
  'makefile',
  '.gitignore',
  '.gitattributes',
  '.editorconfig',
  '.prettierrc',
  '.eslintrc',
  '.npmrc',
  '.nvmrc',
  '.env.example',
  '.cursorrules',
  '.windsurfrules',
  'manifest.webmanifest',
]);

/**
 * 민감한 설정 파일 및 인증정보 여부를 판별한다.
 * .env.example / .env.sample 은 예시 파일이므로 허용하되, 실제 .env / 비밀키 / credential 파일은 차단한다.
 */
export function isSensitiveFile(relativePosixPath: string): boolean {
  const base = path.posix.basename(relativePosixPath).toLowerCase();
  const ext = path.posix.extname(base);

  if (base === '.env.example' || base === '.env.sample' || base === '.env.template') {
    return false;
  }
  if (SENSITIVE_BASENAMES.has(base)) return true;
  if (base.startsWith('.env.')) return true;
  if (SENSITIVE_EXTENSIONS.has(ext)) return true;
  if (/(^|[._-])(secret|secrets|credential|credentials|private[_-]?key)([._-]|$)/.test(base)) {
    // 소스 코드 파일(예: secret-helper.ts)은 제외하고 설정/문서/데이터 파일만 차단
    if (!CODE_EXTENSIONS.has(ext)) return true;
  }
  return false;
}

export function isResourceExtension(ext: string): boolean {
  return RESOURCE_EXTENSIONS.has(ext.toLowerCase());
}

/**
 * 경로, 확장자, 파일명 및 필요 시 콘텐츠를 함께 고려해
 * 파일을 4가지 유형(executable_code / development_doc / auxiliary_code / resource)으로 분류한다.
 */
export function classifyFile(relativePosixPath: string, contentSample?: string): FileClass {
  const lowerPath = relativePosixPath.toLowerCase();
  const segments = lowerPath.split('/').filter(Boolean);
  const dirSegments = segments.slice(0, -1);
  const base = segments[segments.length - 1] ?? '';
  const ext = path.posix.extname(base);

  // 1. 리소스(바이너리/미디어/3D 에셋)
  if (RESOURCE_EXTENSIONS.has(ext)) {
    return 'resource';
  }

  // 리소스 전용 디렉터리 내부의 비-코드 파일은 리소스로 분류 (단, 실제 소스코드는 예외)
  const inResourceDir = dirSegments.some((seg) => RESOURCE_DIR_SEGMENTS.has(seg));
  if (inResourceDir && !CODE_EXTENSIONS.has(ext) && !DOC_EXTENSIONS.has(ext)) {
    return 'resource';
  }

  // 2. 문서 확장자 (.md, .mdx, .txt 등)
  if (DOC_EXTENSIONS.has(ext)) {
    if (KNOWN_DEV_DOC_BASENAMES.has(base)) {
      return 'development_doc';
    }
    // 라이선스/텍스트 데이터 파일(robots.txt 등)은 보조 설정으로 처리
    if (base === 'robots.txt' || base === 'humans.txt' || base === 'cname') {
      return 'auxiliary_code';
    }
    // docs, 에이전트 지침 디렉터리, 또는 마크다운 문서 전반
    if (
      ext === '.md' ||
      ext === '.mdx' ||
      ext === '.rst' ||
      ext === '.adoc' ||
      dirSegments.some((seg) => DOC_DIR_SEGMENTS.has(seg) || AGENT_META_DIR_SEGMENTS.has(seg))
    ) {
      return 'development_doc';
    }
    // 일반 .txt: 문서형 헤딩/서술이 있으면 개발 문서, 아니면 보조 파일
    if (contentSample && /(^|\n)#\s+\S|요구사항|설계|보고서|overview|architecture/i.test(contentSample.slice(0, 1000))) {
      return 'development_doc';
    }
    return 'auxiliary_code';
  }

  // 3. 실행 코드 확장자 (.ts, .js, .py 등) — 폴더명만으로 무조건 제외하지 않고 역할 판단
  if (CODE_EXTENSIONS.has(ext)) {
    // 테스트 파일
    if (
      /\.(test|spec|e2e|cy)\.[a-z0-9]+$/i.test(base) ||
      /^test_.*\.py$/i.test(base) ||
      dirSegments.some((seg) => TEST_DIR_SEGMENTS.has(seg))
    ) {
      return 'auxiliary_code';
    }

    // 빌드/도구 설정 스크립트 (vite.config.ts, vitest.config.ts, eslint.config.js 등)
    if (
      /\.(config|rc)\.[a-z0-9]+$/i.test(base) ||
      /^(vite|vitest|webpack|rollup|babel|postcss|tailwind|eslint|prettier|jest|playwright|capacitor|metro)\.config\./i.test(
        base,
      )
    ) {
      return 'auxiliary_code';
    }

    // 개발/빌드 스크립트 및 CI/에이전트 도구 디렉터리 내 스크립트
    if (
      dirSegments.some((seg) => SCRIPT_TOOL_DIR_SEGMENTS.has(seg) || AGENT_META_DIR_SEGMENTS.has(seg))
    ) {
      return 'auxiliary_code';
    }

    // docs 내부의 실행 가능한 코드 파일:
    // 폴더명이 docs라고 해서 개발 문서로 묶지 않고, 실제 실행 코드(예제/샘플)로 분류한다.
    // (테스트 파일은 위에서 이미 auxiliary_code로 분류됨)
    return 'executable_code';
  }

  // 4. 설정 / 빌드 / 셸 스크립트 / 데이터 파일
  if (
    CONFIG_DATA_EXTENSIONS.has(ext) ||
    AUXILIARY_CONFIG_BASENAMES.has(base) ||
    base.startsWith('tsconfig.') ||
    base.startsWith('docker-compose') ||
    base.startsWith('.eslintrc') ||
    base.startsWith('.prettierrc')
  ) {
    return 'auxiliary_code';
  }

  // 에이전트 메타 디렉터리(.claude, .agents 등) 내 비-문서 설정 파일
  if (dirSegments.some((seg) => AGENT_META_DIR_SEGMENTS.has(seg))) {
    return 'auxiliary_code';
  }

  // 알 수 없는 비-코드 파일은 리소스 또는 보조 파일로 분류 (코드 그래프 오염 방지)
  return 'resource';
}

/**
 * 개발 문서의 경로, 파일명, 제목 및 본문 앞부분을 기반으로
 * 8가지 문서 분류 중 하나로 자동 분류한다. 불확실하면 other_doc 반환.
 */
export function classifyDocumentCategory(relativePosixPath: string, contentMd: string): DocumentCategory {
  const lowerPath = relativePosixPath.toLowerCase();
  const base = path.posix.basename(lowerPath);
  const headText = contentMd.slice(0, 1200).toLowerCase();
  const combined = `${lowerPath}\n${headText}`;

  // 1. 개발 규칙 (AGENTS.md, CLAUDE.md, 컨벤션, 가이드라인)
  if (
    base === 'agents.md' ||
    base === 'claude.md' ||
    base === 'gemini.md' ||
    base === 'codex.md' ||
    base === 'contributing.md' ||
    /(^|\/)(rules|conventions?|guidelines?|styleguide|coding-style|skills?)(\/|[._-]|$)/.test(lowerPath) ||
    /개발\s*규칙|코딩\s*규칙|컨벤션|작업\s*규칙|운영\s*지침/.test(headText)
  ) {
    return 'dev_rules';
  }

  // 2. 기술적 의사결정 (ADR, RFC, Decision)
  if (
    /(^|\/)(adr|adrs|rfc|rfcs|decisions?)(\/|[._-]|$)/.test(lowerPath) ||
    /기술적\s*의사결정|아키텍처\s*결정|decision\s*record|\badr[-_\s]?\d+/i.test(headText)
  ) {
    return 'technical_decision';
  }

  // 3. QA 및 테스트 기록
  if (
    /(^|\/)(qa|test-?reports?|testing|verification|bugs?|audit)(\/|[._-]|$)/.test(lowerPath) ||
    /(^|[._-])(qa|test|bug|verification|audit)([._-]|$)/.test(base) ||
    /qa\s*(보고|기록|결과|체크)|테스트\s*(결과|기록|보고서)|검증\s*결과|버그\s*리포트/.test(headText)
  ) {
    return 'qa_test_record';
  }

  // 4. 작업 결과보고서 / 변경 이력 / 회고
  if (
    base === 'changelog.md' ||
    /(^|\/)(reports?|results?|handoff|walkthrough|retrospective|summary|logs?)(\/|[._-]|$)/.test(lowerPath) ||
    /(report|summary|result|handoff|walkthrough|changelog|완료|결과|보고서)/.test(base) ||
    /작업\s*(결과|완료)\s*보고|결과\s*보고서|완료\s*보고|진행\s*보고|변경\s*이력|handoff/.test(headText)
  ) {
    return 'work_report';
  }

  // 5. 기술 설계 / 아키텍처
  if (
    /(architecture|design|schema|system|api|spec-tech|erd|diagram|infra|deploy)/.test(lowerPath) ||
    /기술\s*설계|시스템\s*설계|아키텍처|데이터\s*모델|스키마\s*설계|api\s*설계/.test(headText)
  ) {
    return 'technical_design';
  }

  // 6. 기획 및 요구사항
  if (
    /(prd|plan|planning|requirements?|roadmap|milestone|phase|feature|backlog|proposal|spec)/.test(lowerPath) ||
    /기획|요구사항|기능\s*명세|로드맵|마일스톤|작업\s*계획|phase\s*\d/i.test(headText)
  ) {
    return 'planning_requirements';
  }

  // 7. 프로젝트 개요
  if (
    base === 'readme.md' ||
    base === 'overview.md' ||
    base === 'index.md' ||
    /프로젝트\s*개요|project\s*overview|getting\s*started/.test(combined)
  ) {
    return 'project_overview';
  }

  // 8. 불확실한 경우 기타 문서
  return 'other_doc';
}

export function extractDocumentTitle(relativePosixPath: string, contentMd: string): string {
  const lines = contentMd.split(/\r?\n/);
  for (const line of lines.slice(0, 25)) {
    const match = line.match(/^\s*#\s+(.+?)\s*#*$/);
    if (match && match[1]) {
      const cleaned = match[1].trim();
      if (cleaned.length > 0) {
        return cleaned.slice(0, 180);
      }
    }
  }
  const base = path.posix.basename(relativePosixPath, path.posix.extname(relativePosixPath));
  if (base.toLowerCase() === 'readme') {
    const dir = path.posix.dirname(relativePosixPath);
    return dir === '.' ? 'README' : `${dir} README`;
  }
  return base || relativePosixPath;
}

export function extractDocumentSummary(contentMd: string): string {
  const lines = contentMd.split(/\r?\n/);
  const parts: string[] = [];
  let inCodeFence = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('```')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence || !line) {
      if (parts.length > 0 && !line) break;
      continue;
    }
    if (line.startsWith('#') || line.startsWith('---') || line.startsWith('<!--') || line.startsWith('|')) {
      continue;
    }
    parts.push(line.replace(/^[-*>\d.]+\s*/, ''));
    if (parts.join(' ').length >= 220) break;
  }
  const joined = parts.join(' ').trim();
  return joined.length > 240 ? `${joined.slice(0, 237)}...` : joined;
}
