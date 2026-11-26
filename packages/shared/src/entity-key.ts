export type CodeNodeKeyPrefix = 'category' | 'dir' | 'file' | 'symbol';

export interface ParsedCodeNodeKey {
  prefix: CodeNodeKeyPrefix;
  path: string;
  symbol?: string;
}

export interface ParsedInlineEntityRef {
  raw: string;
  entityType: 'code_node' | 'knowledge' | 'wiki_page' | 'work_session';
  targetId: string;
  label?: string;
}

/**
 * Windows/POSIX 구분 없이 모든 내부 경로를 일관된 POSIX 형태(`/`)로 정규화한다.
 */
export function normalizePosixPath(inputPath: string): string {
  const replaced = inputPath.replace(/\\/g, '/').replace(/\/+/g, '/').trim();
  const withoutLeading = replaced.replace(/^\.\//, '').replace(/^\/+/, '');
  const withoutTrailing = withoutLeading.replace(/\/+$/, '');
  return withoutTrailing === '.' ? '' : withoutTrailing;
}

export function makeCategoryKey(categoryPath: string): string {
  const norm = normalizePosixPath(categoryPath);
  return `category:${norm || 'root'}`;
}

export function makeDirKey(dirPath: string): string {
  const norm = normalizePosixPath(dirPath);
  return `dir:${norm || '.'}`;
}

export function makeFileKey(filePath: string): string {
  const norm = normalizePosixPath(filePath);
  return `file:${norm}`;
}

export function makeSymbolKey(filePath: string, symbolPath: string): string {
  const norm = normalizePosixPath(filePath);
  return `symbol:${norm}#${symbolPath}`;
}

export function parseCodeNodeKey(key: string): ParsedCodeNodeKey | null {
  const colonIdx = key.indexOf(':');
  if (colonIdx <= 0) return null;
  const prefix = key.slice(0, colonIdx) as CodeNodeKeyPrefix;
  if (!['category', 'dir', 'file', 'symbol'].includes(prefix)) {
    return null;
  }
  const rest = key.slice(colonIdx + 1);
  if (prefix === 'symbol') {
    const hashIdx = rest.indexOf('#');
    if (hashIdx <= 0) return null;
    return {
      prefix,
      path: normalizePosixPath(rest.slice(0, hashIdx)),
      symbol: rest.slice(hashIdx + 1),
    };
  }
  return {
    prefix,
    path: normalizePosixPath(rest),
  };
}

/**
 * 위키/지식 마크다운에서 `[[file:src/a.ts]]`, `[[symbol:src/a.ts#Foo|설명]]`,
 * `[[knowledge:kn_...]]`, `[[wiki:architecture]]` 형식의 엔티티 참조를 추출한다.
 */
export function extractInlineEntityRefs(markdown: string): ParsedInlineEntityRef[] {
  const regex = /\[\[(category|dir|file|symbol|knowledge|wiki|session):([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  const results: ParsedInlineEntityRef[] = [];
  let match: RegExpExecArray | null;

  while ((match = regex.exec(markdown)) !== null) {
    const raw = match[0];
    const kind = match[1];
    const body = (match[2] ?? '').trim();
    const label = match[3]?.trim();
    if (!kind || !body) continue;

    if(kind==='session'){results.push({raw,entityType:'work_session',targetId:body,label});}
    else if (kind === 'knowledge') {
      results.push({ raw, entityType: 'knowledge', targetId: body, label });
    } else if (kind === 'wiki') {
      results.push({ raw, entityType: 'wiki_page', targetId: body, label });
    } else {
      const normalizedBody =
        kind === 'symbol'
          ? (() => {
              const hashIdx = body.indexOf('#');
              if (hashIdx <= 0) return normalizePosixPath(body);
              return `${normalizePosixPath(body.slice(0, hashIdx))}#${body.slice(hashIdx + 1)}`;
            })()
          : normalizePosixPath(body);
      results.push({
        raw,
        entityType: 'code_node',
        targetId: `${kind}:${normalizedBody}`,
        label,
      });
    }
  }
  return results;
}

export function slugify(input: string): string {
  const ascii = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9가-힣\s_-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return ascii || 'item';
}
