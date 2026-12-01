import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { makeDirKey, makeFileKey, makeSymbolKey, normalizePosixPath, type CodeOverview } from '@devatlas/shared';
import { collectCodeFacts, describeDocumentation } from '../code-overview.js';
import type { AnalyzedEdge, AnalyzedNode, AnalyzerContext, LanguageAnalyzer, ScannedFile } from '../types.js';

interface TreeSitterNode {
  type: string;
  text: string;
  startPosition: { row: number; column: number };
  endPosition: { row: number; column: number };
  namedChildren: TreeSitterNode[];
  childForFieldName(name: string): TreeSitterNode | null;
}

interface TreeSitterParser {
  setLanguage(lang: unknown): void;
  parse(input: string): { rootNode: TreeSitterNode };
}

interface PythonFileParsed {
  file: ScannedFile;
  fileKey: string;
  localSymbols: Map<string, string>;
  classMethods: Map<string, Map<string, string>>;
  importedSymbols: Map<string, { targetFilePath: string; importedName: string }>;
  importedModules: Map<string, string>;
  pendingCalls: Array<{ callerKey: string; enclosingClass?: string; calleeExpr: string }>;
  pendingBases: Array<{ classKey: string; baseName: string }>;
}

const require = createRequire(import.meta.url);

let cachedPythonParserPromise: Promise<TreeSitterParser | null> | null = null;

async function getPythonWasmParser(): Promise<TreeSitterParser | null> {
  if (cachedPythonParserPromise) return cachedPythonParserPromise;

  cachedPythonParserPromise = (async () => {
    try {
      const treeSitterMod = await import('web-tree-sitter');
      const ParserCtor = (treeSitterMod.default ?? treeSitterMod) as {
        init: (opts?: Record<string, unknown>) => Promise<void>;
        new (): TreeSitterParser;
        Language: { load: (wasmPath: string) => Promise<unknown> };
      };

      const wasmRuntimePath = require.resolve('web-tree-sitter/tree-sitter.wasm');
      await ParserCtor.init({
        locateFile: () => wasmRuntimePath,
      });

      const pyWasmPath = require.resolve('tree-sitter-wasms/out/tree-sitter-python.wasm');
      const pyLang = await ParserCtor.Language.load(pyWasmPath);
      const parser = new ParserCtor();
      parser.setLanguage(pyLang);
      return parser;
    } catch {
      return null;
    }
  })();

  return cachedPythonParserPromise;
}

function hashSnippet(text: string): string {
  return createHash('sha256')
    .update(text.replace(/\r\n/g, '\n'), 'utf8')
    .digest('hex')
    .slice(0, 16);
}

function resolvePythonModulePath(
  fromPosixPath: string,
  moduleSpec: string,
  leadingDots: number,
  fileByPath: Map<string, ScannedFile>,
): string | null {
  const tryBase = (base: string): string | null => {
    const clean = normalizePosixPath(base);
    if (!clean) return null;
    if (fileByPath.has(`${clean}.py`)) return `${clean}.py`;
    if (fileByPath.has(`${clean}/__init__.py`)) return `${clean}/__init__.py`;
    return null;
  };

  const relParts = moduleSpec ? moduleSpec.split('.').filter(Boolean) : [];

  if (leadingDots > 0) {
    let dir = path.posix.dirname(fromPosixPath);
    if (dir === '.') dir = '';
    for (let i = 1; i < leadingDots; i += 1) {
      dir = path.posix.dirname(dir);
      if (dir === '.') dir = '';
    }
    const base = path.posix.join(dir, ...relParts);
    return tryBase(base);
  }

  // 프로젝트 루트 또는 src/ 기준 절대 모듈 해석
  const direct = tryBase(relParts.join('/'));
  if (direct) return direct;
  return tryBase(['src', ...relParts].join('/'));
}

function extractCallsFromTreeSitterNode(
  node: TreeSitterNode,
  callerKey: string,
  enclosingClass: string | undefined,
  out: PythonFileParsed['pendingCalls'],
): void {
  if (node.type === 'call') {
    const fnNode = node.childForFieldName('function');
    if (fnNode) {
      out.push({ callerKey, enclosingClass, calleeExpr: fnNode.text.trim() });
    }
  }
  for (const child of node.namedChildren) {
    if (child.type === 'function_definition' || child.type === 'class_definition') {
      continue;
    }
    extractCallsFromTreeSitterNode(child, callerKey, enclosingClass, out);
  }
}

function showExpression(node: TreeSitterNode | null | undefined, depth = 0): string | undefined {
  if (!node || depth >= 5) return;
  if (/^(identifier|attribute)$/.test(node.type) && /^[\w.]+$/u.test(node.text)) return node.text;
  if (['true', 'false', 'none', 'integer', 'float'].includes(node.type)) return node.text;
  if (node.type === 'call') {
    const target = showExpression(node.childForFieldName('function'), depth + 1);
    return target && `${target}()`;
  }
  if (node.type === 'await' || node.type === 'not_operator') {
    const value = showExpression(node.namedChildren[0], depth + 1);
    return value && `${node.type === 'await' ? 'await' : 'not'} ${value}`;
  }
  if (node.type === 'comparison_operator' || node.type === 'boolean_operator') {
    const [left, right, ...rest] = node.namedChildren;
    if (!left || !right || rest.length) return;
    const operator = node.text.slice(left.text.length, node.text.length - right.text.length).trim();
    const start = showExpression(left, depth + 1);
    const end = showExpression(right, depth + 1);
    if (start && end && /^(and|or|is(?: not)?|in|not in|[!<>=]=?|<>)$/.test(operator)) return `${start} ${operator} ${end}`;
  }
  return ({ string: '문자열', concatenated_string: '문자열', dictionary: '딕셔너리', list: '리스트', tuple: '튜플' } as Record<string, string>)[node.type];
}

function pythonOverview(body: TreeSitterNode | null, extractFlow = true): CodeOverview | undefined {
  if (!body) return;
  const { facts, add } = collectCodeFacts();
  const first = body.namedChildren.find((node) => node.type !== 'comment');
  const doc = first?.type === 'expression_statement' ? first.namedChildren[0] : undefined;
  const rawDoc = doc?.type === 'string' ? doc.text.match(/^[rRuU]?("""|'''|"|')([\s\S]*)\1$/)?.[2] : undefined;
  const documentation = rawDoc && doc ? describeDocumentation(rawDoc, doc.startPosition.row + 1) : undefined;

  const visit = (node: TreeSitterNode) => {
    if (['function_definition', 'class_definition', 'decorated_definition', 'lambda'].includes(node.type)) return;
    const line = node.startPosition.row + 1;
    const expression = node.namedChildren[0];
    if (node.type === 'if_statement' || node.type === 'elif_clause') {
      add('branch', showExpression(node.childForFieldName('condition')) ?? '조건 검사', line);
    } else if (node.type === 'return_statement') {
      add('return', expression ? showExpression(expression) ?? '표현식' : '값 없이 종료', line);
    } else if (node.type === 'raise_statement') {
      add('throw', expression ? showExpression(expression) ?? '예외 값' : '현재 예외 다시 발생', line);
    } else if (node.type === 'await') {
      add('await', showExpression(expression), line);
    } else if (node.type === 'call') {
      add('call', showExpression(node), line);
    } else if (node.type === 'assignment' || node.type === 'augmented_assignment') {
      const target = node.childForFieldName('left');
      if (target?.type === 'attribute') add('write', showExpression(target), line);
    }
    for (const child of node.namedChildren) visit(child);
  };

  if (extractFlow) visit(body);
  return documentation || facts.length ? { documentation, facts } : undefined;
}

export class PythonAnalyzer implements LanguageAnalyzer {
  public readonly id = 'python';

  public supports(file: ScannedFile): boolean {
    return file.extension === '.py';
  }

  public async analyze(
    files: ScannedFile[],
    context: AnalyzerContext,
  ): Promise<{ nodes: AnalyzedNode[]; edges: AnalyzedEdge[] }> {
    const nodes: AnalyzedNode[] = [];
    const edges: AnalyzedEdge[] = [];
    const parser = await getPythonWasmParser();
    const parsedByPath = new Map<string, PythonFileParsed>();

    for (const file of files) {
      const fileKey = makeFileKey(file.relativePath);
      const dirPosix = path.posix.dirname(file.relativePath);
      const parentKey = dirPosix === '.' ? file.categoryKey : makeDirKey(dirPosix);
      const totalLines = file.content.split(/\r?\n/).length;
      const tree = parser?.parse(file.content);

      nodes.push({
        canonicalKey: fileKey,
        kind: 'file',
        name: path.posix.basename(file.relativePath),
        filePath: file.relativePath,
        parentKey,
        categoryKey: file.categoryKey,
        language: 'python',
        startLine: 1,
        endLine: totalLines,
        signature: null,
        exported: false,
        contentHash: file.contentHash,
        metadata: {
          sizeBytes: file.sizeBytes,
          parser: tree ? 'tree-sitter-wasm' : 'fallback',
          codeOverview: tree ? pythonOverview(tree.rootNode) : undefined,
        },
      });

      const info: PythonFileParsed = {
        file,
        fileKey,
        localSymbols: new Map(),
        classMethods: new Map(),
        importedSymbols: new Map(),
        importedModules: new Map(),
        pendingCalls: [],
        pendingBases: [],
      };
      parsedByPath.set(file.relativePath, info);

      if (tree) {
        this.parseWithTreeSitter(tree.rootNode, info, context.fileByPath, nodes, edges);
      } else {
        this.parseWithFallback(info, context.fileByPath, nodes, edges);
      }
    }

    // Pass 2: 상속 및 정적 호출 해석
    for (const info of parsedByPath.values()) {
      for (const base of info.pendingBases) {
        const local = info.localSymbols.get(base.baseName);
        if (local) {
          edges.push({
            sourceKey: base.classKey,
            targetKey: local,
            kind: 'extends',
            resolution: 'exact',
          });
          continue;
        }
        const imp = info.importedSymbols.get(base.baseName);
        if (imp) {
          const targetSym = parsedByPath.get(imp.targetFilePath)?.localSymbols.get(imp.importedName);
          if (targetSym) {
            edges.push({
              sourceKey: base.classKey,
              targetKey: targetSym,
              kind: 'extends',
              resolution: 'resolved_import',
            });
          }
        }
      }

      for (const call of info.pendingCalls) {
        const expr = call.calleeExpr;
        if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(expr)) {
          const local = info.localSymbols.get(expr);
          if (local) {
            edges.push({
              sourceKey: call.callerKey,
              targetKey: local,
              kind: 'calls',
              resolution: 'exact',
            });
            continue;
          }
          const imp = info.importedSymbols.get(expr);
          if (imp) {
            const targetSym = parsedByPath.get(imp.targetFilePath)?.localSymbols.get(imp.importedName);
            if (targetSym) {
              edges.push({
                sourceKey: call.callerKey,
                targetKey: targetSym,
                kind: 'calls',
                resolution: 'resolved_import',
              });
            }
          }
        } else if (expr.startsWith('self.') && call.enclosingClass) {
          const methodName = expr.slice('self.'.length);
          const targetMethod = info.classMethods.get(call.enclosingClass)?.get(methodName);
          if (targetMethod) {
            edges.push({
              sourceKey: call.callerKey,
              targetKey: targetMethod,
              kind: 'calls',
              resolution: 'exact',
            });
          }
        } else if (/^[a-zA-Z_][a-zA-Z0-9_]*\.[a-zA-Z_][a-zA-Z0-9_]*$/.test(expr)) {
          const [modAlias, symName] = expr.split('.') as [string, string];
          const targetPath = info.importedModules.get(modAlias);
          if (targetPath) {
            const targetSym = parsedByPath.get(targetPath)?.localSymbols.get(symName);
            if (targetSym) {
              edges.push({
                sourceKey: call.callerKey,
                targetKey: targetSym,
                kind: 'calls',
                resolution: 'resolved_import',
              });
            }
          }
        }
      }
    }

    return { nodes, edges };
  }

  private parseWithTreeSitter(
    root: TreeSitterNode,
    info: PythonFileParsed,
    fileByPath: Map<string, ScannedFile>,
    nodes: AnalyzedNode[],
    edges: AnalyzedEdge[],
  ): void {
    const handleStatement = (stmt: TreeSitterNode): void => {
      if (stmt.type === 'decorated_definition') {
        const inner = stmt.namedChildren.find(
          (c) => c.type === 'function_definition' || c.type === 'class_definition',
        );
        if (inner) handleStatement(inner);
        return;
      }

      if (stmt.type === 'import_statement') {
        for (const child of stmt.namedChildren) {
          const rawText = child.text.trim();
          const asMatch = rawText.match(/^([a-zA-Z0-9_.]+)\s+as\s+([a-zA-Z0-9_]+)$/);
          const modName = asMatch ? asMatch[1]! : rawText;
          const alias = asMatch ? asMatch[2]! : modName.split('.').pop()!;
          const targetPath = resolvePythonModulePath(info.file.relativePath, modName, 0, fileByPath);
          if (targetPath) {
            info.importedModules.set(alias, targetPath);
            edges.push({
              sourceKey: info.fileKey,
              targetKey: makeFileKey(targetPath),
              kind: 'imports',
              resolution: 'resolved_import',
              metadata: { specifier: modName },
            });
          }
        }
        return;
      }

      if (stmt.type === 'import_from_statement') {
        const text = stmt.text.replace(/\s+/g, ' ').trim();
        const match = text.match(/^from\s+(\.*)([a-zA-Z0-9_.]*)\s+import\s+(.+)$/);
        if (match) {
          const dots = match[1]?.length ?? 0;
          const modName = match[2] ?? '';
          const importedList = match[3]!.replace(/[()]/g, '').split(',');
          const targetPath = resolvePythonModulePath(info.file.relativePath, modName, dots, fileByPath);
          if (targetPath) {
            edges.push({
              sourceKey: info.fileKey,
              targetKey: makeFileKey(targetPath),
              kind: 'imports',
              resolution: 'resolved_import',
              metadata: { specifier: `${'.'.repeat(dots)}${modName}` },
            });
            for (const item of importedList) {
              const cleaned = item.trim();
              if (!cleaned || cleaned === '*') continue;
              const asMatch = cleaned.match(/^([a-zA-Z0-9_]+)\s+as\s+([a-zA-Z0-9_]+)$/);
              const importedName = asMatch ? asMatch[1]! : cleaned;
              const localName = asMatch ? asMatch[2]! : cleaned;
              info.importedSymbols.set(localName, { targetFilePath: targetPath, importedName });
            }
          }
        }
        return;
      }

      if (stmt.type === 'class_definition') {
        const nameNode = stmt.childForFieldName('name');
        if (!nameNode) return;
        const className = nameNode.text.trim();
        const classKey = makeSymbolKey(info.file.relativePath, className);
        info.localSymbols.set(className, classKey);
        const methodMap = new Map<string, string>();
        info.classMethods.set(className, methodMap);

        nodes.push({
          canonicalKey: classKey,
          kind: 'class',
          name: className,
          filePath: info.file.relativePath,
          parentKey: info.fileKey,
          categoryKey: info.file.categoryKey,
          language: 'python',
          startLine: stmt.startPosition.row + 1,
          endLine: stmt.endPosition.row + 1,
          signature: `class ${className}`,
          exported: !className.startsWith('_'),
          contentHash: hashSnippet(stmt.text),
          metadata: { codeOverview: pythonOverview(stmt.childForFieldName('body'), false) },
        });
        edges.push({
          sourceKey: info.fileKey,
          targetKey: classKey,
          kind: 'contains',
          resolution: 'exact',
        });

        const superclasses = stmt.childForFieldName('superclasses');
        if (superclasses) {
          for (const arg of superclasses.namedChildren) {
            const baseName = arg.text.trim();
            if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(baseName)) {
              info.pendingBases.push({ classKey, baseName });
            }
          }
        }

        const body = stmt.childForFieldName('body');
        if (body) {
          for (const member of body.namedChildren) {
            const fnNode =
              member.type === 'decorated_definition'
                ? member.namedChildren.find((c) => c.type === 'function_definition')
                : member.type === 'function_definition'
                  ? member
                  : null;
            if (!fnNode) continue;

            const mNameNode = fnNode.childForFieldName('name');
            if (!mNameNode) continue;
            const methodName = mNameNode.text.trim();
            const methodKey = makeSymbolKey(info.file.relativePath, `${className}.${methodName}`);
            const paramsNode = fnNode.childForFieldName('parameters');
            methodMap.set(methodName, methodKey);

            nodes.push({
              canonicalKey: methodKey,
              kind: 'method',
              name: `${className}.${methodName}`,
              filePath: info.file.relativePath,
              parentKey: classKey,
              categoryKey: info.file.categoryKey,
              language: 'python',
              startLine: fnNode.startPosition.row + 1,
              endLine: fnNode.endPosition.row + 1,
              signature: `def ${className}.${methodName}${paramsNode?.text ?? '()'}`.slice(0, 240),
              exported: !methodName.startsWith('_'),
              contentHash: hashSnippet(fnNode.text),
              metadata: { codeOverview: pythonOverview(fnNode.childForFieldName('body')) },
            });
            edges.push({
              sourceKey: classKey,
              targetKey: methodKey,
              kind: 'contains',
              resolution: 'exact',
            });

            const mBody = fnNode.childForFieldName('body');
            if (mBody) {
              extractCallsFromTreeSitterNode(mBody, methodKey, className, info.pendingCalls);
            }
          }
        }
        return;
      }

      if (stmt.type === 'function_definition') {
        const nameNode = stmt.childForFieldName('name');
        if (!nameNode) return;
        const fnName = nameNode.text.trim();
        const fnKey = makeSymbolKey(info.file.relativePath, fnName);
        const paramsNode = stmt.childForFieldName('parameters');
        info.localSymbols.set(fnName, fnKey);

        nodes.push({
          canonicalKey: fnKey,
          kind: 'function',
          name: fnName,
          filePath: info.file.relativePath,
          parentKey: info.fileKey,
          categoryKey: info.file.categoryKey,
          language: 'python',
          startLine: stmt.startPosition.row + 1,
          endLine: stmt.endPosition.row + 1,
          signature: `def ${fnName}${paramsNode?.text ?? '()'}`.slice(0, 240),
          exported: !fnName.startsWith('_'),
          contentHash: hashSnippet(stmt.text),
          metadata: { codeOverview: pythonOverview(stmt.childForFieldName('body')) },
        });
        edges.push({
          sourceKey: info.fileKey,
          targetKey: fnKey,
          kind: 'contains',
          resolution: 'exact',
        });

        const body = stmt.childForFieldName('body');
        if (body) {
          extractCallsFromTreeSitterNode(body, fnKey, undefined, info.pendingCalls);
        }
      }
    };

    for (const stmt of root.namedChildren) {
      handleStatement(stmt);
    }
  }

  /**
   * WASM 파서 로딩에 실패한 환경에서도 Python 기본 구조(class, def, import)를 안전하게 추출한다.
   */
  private parseWithFallback(
    info: PythonFileParsed,
    fileByPath: Map<string, ScannedFile>,
    nodes: AnalyzedNode[],
    edges: AnalyzedEdge[],
  ): void {
    const lines = info.file.content.split(/\r?\n/);
    let currentClass: string | null = null;
    let currentClassKey: string | null = null;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      const lineNo = i + 1;

      const fromImp = line.match(/^\s*from\s+(\.*)([a-zA-Z0-9_.]*)\s+import\s+(.+)$/);
      if (fromImp) {
        const targetPath = resolvePythonModulePath(
          info.file.relativePath,
          fromImp[2] ?? '',
          fromImp[1]?.length ?? 0,
          fileByPath,
        );
        if (targetPath) {
          edges.push({
            sourceKey: info.fileKey,
            targetKey: makeFileKey(targetPath),
            kind: 'imports',
            resolution: 'resolved_import',
          });
        }
        continue;
      }

      const plainImp = line.match(/^\s*import\s+([a-zA-Z0-9_.]+)/);
      if (plainImp) {
        const targetPath = resolvePythonModulePath(info.file.relativePath, plainImp[1]!, 0, fileByPath);
        if (targetPath) {
          edges.push({
            sourceKey: info.fileKey,
            targetKey: makeFileKey(targetPath),
            kind: 'imports',
            resolution: 'resolved_import',
          });
        }
        continue;
      }

      const clsMatch = line.match(/^class\s+([a-zA-Z_][a-zA-Z0-9_]*)/);
      if (clsMatch) {
        currentClass = clsMatch[1]!;
        currentClassKey = makeSymbolKey(info.file.relativePath, currentClass);
        info.localSymbols.set(currentClass, currentClassKey);
        nodes.push({
          canonicalKey: currentClassKey,
          kind: 'class',
          name: currentClass,
          filePath: info.file.relativePath,
          parentKey: info.fileKey,
          categoryKey: info.file.categoryKey,
          language: 'python',
          startLine: lineNo,
          endLine: lineNo,
          signature: `class ${currentClass}`,
          exported: !currentClass.startsWith('_'),
          contentHash: hashSnippet(line),
        });
        edges.push({ sourceKey: info.fileKey, targetKey: currentClassKey, kind: 'contains', resolution: 'exact' });
        continue;
      }

      const topFn = line.match(/^def\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*(\([^)]*\))/);
      if (topFn) {
        currentClass = null;
        currentClassKey = null;
        const fnKey = makeSymbolKey(info.file.relativePath, topFn[1]!);
        info.localSymbols.set(topFn[1]!, fnKey);
        nodes.push({
          canonicalKey: fnKey,
          kind: 'function',
          name: topFn[1]!,
          filePath: info.file.relativePath,
          parentKey: info.fileKey,
          categoryKey: info.file.categoryKey,
          language: 'python',
          startLine: lineNo,
          endLine: lineNo,
          signature: `def ${topFn[1]}${topFn[2]}`,
          exported: !topFn[1]!.startsWith('_'),
          contentHash: hashSnippet(line),
        });
        edges.push({ sourceKey: info.fileKey, targetKey: fnKey, kind: 'contains', resolution: 'exact' });
        continue;
      }

      const methodFn = line.match(/^\s{2,}def\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*(\([^)]*\))/);
      if (methodFn && currentClass && currentClassKey) {
        const methodKey = makeSymbolKey(info.file.relativePath, `${currentClass}.${methodFn[1]}`);
        nodes.push({
          canonicalKey: methodKey,
          kind: 'method',
          name: `${currentClass}.${methodFn[1]}`,
          filePath: info.file.relativePath,
          parentKey: currentClassKey,
          categoryKey: info.file.categoryKey,
          language: 'python',
          startLine: lineNo,
          endLine: lineNo,
          signature: `def ${currentClass}.${methodFn[1]}${methodFn[2]}`,
          exported: !methodFn[1]!.startsWith('_'),
          contentHash: hashSnippet(line),
        });
        edges.push({ sourceKey: currentClassKey, targetKey: methodKey, kind: 'contains', resolution: 'exact' });
      }
    }
  }
}
