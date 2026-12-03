import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { makeDirKey, makeFileKey, makeSymbolKey, normalizePosixPath, type CodeOverview } from '@devatlas/shared';
import { collectCodeFacts, describeDocumentation } from '../code-overview.js';
import type { AnalyzedEdge, AnalyzedNode, AnalyzerContext, LanguageAnalyzer, ScannedFile } from '../types.js';

const TS_JS_EXTS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const RESOLVE_CANDIDATE_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

interface ParsedFileInfo {
  file: ScannedFile;
  sourceFile: ts.SourceFile;
  fileKey: string;
  localSymbols: Map<string, string>; // symbolName -> canonicalKey
  classMethods: Map<string, Map<string, string>>; // className -> (methodName -> canonicalKey)
  namedImports: Map<string, { targetFilePath: string; importedName: string }>; // localName -> target
  namespaceImports: Map<string, string>; // localNamespace -> targetFilePath
  defaultImports: Map<string, string>; // localDefault -> targetFilePath
}

function hashSnippet(text: string): string {
  return createHash('sha256')
    .update(text.replace(/\r\n/g, '\n'), 'utf8')
    .digest('hex')
    .slice(0, 16);
}

function loadTsPathAliases(rootPath: string): Array<{ prefix: string; targetPrefixes: string[] }> {
  const aliases: Array<{ prefix: string; targetPrefixes: string[] }> = [];
  const tsconfigPath = path.join(rootPath, 'tsconfig.json');
  if (!fs.existsSync(tsconfigPath)) return aliases;

  try {
    const parsed = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
    const pathsObj = parsed.config?.compilerOptions?.paths as Record<string, string[]> | undefined;
    const baseUrl = (parsed.config?.compilerOptions?.baseUrl as string | undefined) ?? '.';
    if (!pathsObj) return aliases;

    for (const [pattern, targets] of Object.entries(pathsObj)) {
      if (!Array.isArray(targets)) continue;
      const cleanPattern = pattern.endsWith('/*') ? pattern.slice(0, -1) : pattern;
      const cleanTargets = targets.map((t) => {
        const joined = normalizePosixPath(path.posix.join(normalizePosixPath(baseUrl), t));
        return joined.endsWith('/*') ? joined.slice(0, -1) : joined;
      });
      aliases.push({ prefix: cleanPattern, targetPrefixes: cleanTargets });
    }
  } catch {
    // ignore malformed tsconfig
  }

  return aliases;
}

function loadWorkspacePackageMap(rootPath: string, allFiles: ScannedFile[]): Map<string, string> {
  const pkgMap = new Map<string, string>();
  const pkgJsonFiles = allFiles.filter(
    (f) => f.relativePath.endsWith('/package.json') || f.relativePath === 'package.json',
  );

  for (const pkgFile of pkgJsonFiles) {
    try {
      const json = JSON.parse(pkgFile.content) as { name?: string };
      if (!json.name) continue;
      const dir = path.posix.dirname(pkgFile.relativePath);
      const srcIndex = dir === '.' ? 'src/index.ts' : `${dir}/src/index.ts`;
      const altIndex = dir === '.' ? 'index.ts' : `${dir}/index.ts`;
      pkgMap.set(json.name, srcIndex);
      if (!allFiles.some((f) => f.relativePath === srcIndex)) {
        pkgMap.set(json.name, altIndex);
      }
    } catch {
      // ignore invalid package.json
    }
  }
  return pkgMap;
}

function resolveImportSpecifier(
  fromPosixPath: string,
  specifier: string,
  fileByPath: Map<string, ScannedFile>,
  aliases: Array<{ prefix: string; targetPrefixes: string[] }>,
  workspacePkgMap: Map<string, string>,
): string | null {
  const tryCandidates = (basePosix: string): string | null => {
    const clean = normalizePosixPath(basePosix);
    if (fileByPath.has(clean)) return clean;

    // ESM TS에서 './foo.js'로 임포트된 경우 './foo.ts' / './foo.tsx'로 매핑
    const jsExtMatch = clean.match(/\.(m|c)?jsx?$/i);
    if (jsExtMatch) {
      const withoutExt = clean.slice(0, -jsExtMatch[0].length);
      for (const ext of RESOLVE_CANDIDATE_EXTS) {
        if (fileByPath.has(`${withoutExt}${ext}`)) return `${withoutExt}${ext}`;
      }
    }

    for (const ext of RESOLVE_CANDIDATE_EXTS) {
      if (fileByPath.has(`${clean}${ext}`)) return `${clean}${ext}`;
    }

    for (const ext of RESOLVE_CANDIDATE_EXTS) {
      const idx = `${clean}/index${ext}`;
      if (fileByPath.has(idx)) return idx;
    }

    return null;
  };

  if (specifier.startsWith('.')) {
    const fromDir = path.posix.dirname(fromPosixPath);
    const joined = path.posix.normalize(path.posix.join(fromDir === '.' ? '' : fromDir, specifier));
    return tryCandidates(joined);
  }

  // 모노레포 워크스페이스 패키지 직접 해석 (예: '@devatlas/core')
  const directPkg = workspacePkgMap.get(specifier);
  if (directPkg) {
    const found = tryCandidates(directPkg);
    if (found) return found;
  }

  // tsconfig paths 별칭 해석
  for (const alias of aliases) {
    if (specifier === alias.prefix || specifier.startsWith(alias.prefix)) {
      const suffix = specifier.slice(alias.prefix.length);
      for (const targetPrefix of alias.targetPrefixes) {
        const found = tryCandidates(`${targetPrefix}${suffix}`);
        if (found) return found;
      }
    }
  }

  return null;
}

function getLineSpan(sourceFile: ts.SourceFile, node: ts.Node): { startLine: number; endLine: number } {
  const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  const end = sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
  return { startLine: start, endLine: end };
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return Boolean(mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function buildFunctionSignature(
  name: string,
  params: ts.NodeArray<ts.ParameterDeclaration>,
  returnType: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
): string {
  const paramStr = params
    .map((p) => p.getText(sourceFile).replace(/\s+/g, ' ').trim())
    .join(', ');
  const retStr = returnType ? `: ${returnType.getText(sourceFile).replace(/\s+/g, ' ').trim()}` : '';
  return `${name}(${paramStr})${retStr}`.slice(0, 240);
}

function showExpression(node: ts.Expression | undefined, depth = 0): string | undefined {
  if (!node || depth >= 5) return;
  const show = (expression: ts.Expression) => showExpression(expression, depth + 1);
  if (ts.isIdentifier(node) || ts.isNumericLiteral(node)) return node.text;
  if (node.kind === ts.SyntaxKind.ThisKeyword || node.kind === ts.SyntaxKind.SuperKeyword) return node.getText();
  if ([ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(node.kind)) return node.getText();
  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) return '문자열';
  if (ts.isPropertyAccessExpression(node)) {
    const owner = show(node.expression);
    return owner && `${owner}${node.questionDotToken ? '?.' : '.'}${node.name.text}`;
  }
  if (ts.isCallExpression(node)) {
    const callee = show(node.expression);
    return callee && `${callee}()`;
  }
  if (ts.isAwaitExpression(node)) {
    const value = show(node.expression);
    return value && `await ${value}`;
  }
  if (ts.isObjectLiteralExpression(node)) {
    const fields = node.properties.flatMap((property) => property.name && ts.isIdentifier(property.name) ? [property.name.text] : []);
    return fields.length ? `객체 { ${fields.slice(0, 4).join(', ')}${fields.length > 4 ? ', …' : ''} }` : '객체';
  }
  if (ts.isArrayLiteralExpression(node)) return '배열';
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
    const tag = ts.isJsxElement(node) ? node.openingElement.tagName : node.tagName;
    return `JSX <${tag.getText()}>`;
  }
  if (ts.isJsxFragment(node)) return 'JSX 프래그먼트';
  if (ts.isPrefixUnaryExpression(node)) {
    const value = show(node.operand);
    return value && `${ts.tokenToString(node.operator) ?? ''}${value}`;
  }
  if (ts.isBinaryExpression(node)) {
    const left = show(node.left);
    const right = show(node.right);
    const operator = ts.tokenToString(node.operatorToken.kind);
    return left && right && operator ? `${left} ${operator} ${right}` : undefined;
  }
  return ts.isParenthesizedExpression(node) ? show(node.expression) : undefined;
}

function codeOverview(
  declaration: ts.Node,
  source: ts.SourceFile,
  body?: ts.ConciseBody,
): CodeOverview | undefined {
  const { facts, add } = collectCodeFacts();
  const lineOf = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const documentationNode = ts.getJSDocCommentsAndTags(declaration).find(ts.isJSDoc);
  const documentation = documentationNode && describeDocumentation(ts.getTextOfJSDocComment(documentationNode.comment) ?? '', lineOf(documentationNode));

  const visit = (node: ts.Node) => {
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
    if (ts.isIfStatement(node) || ts.isConditionalExpression(node)) {
      const condition = ts.isIfStatement(node) ? node.expression : node.condition;
      add('branch', showExpression(condition) ?? '조건 검사', lineOf(node));
    }
    if (ts.isCallExpression(node)) {
      const callee = showExpression(node.expression);
      const route = callee?.match(/^(?:app|router|fastify)\.(get|post|put|patch|delete|head|options)$/);
      const routePath = node.arguments[0];
      if (route && routePath && ts.isStringLiteral(routePath) && /^\/[\w/.:*-]*$/.test(routePath.text) && node.arguments.length > 1) {
        add('route', `${route[1]!.toUpperCase()} ${routePath.text}`, lineOf(node));
      }
      add('call', showExpression(node), lineOf(node));
    }
    if (ts.isAwaitExpression(node)) add('await', showExpression(node.expression), lineOf(node));
    if (ts.isReturnStatement(node)) add('return', node.expression ? showExpression(node.expression) ?? '표현식' : '값 없이 종료', lineOf(node));
    if (ts.isThrowStatement(node)) {
      const expression = node.expression;
      add('throw', (ts.isNewExpression(expression) ? showExpression(expression.expression) : showExpression(expression)) ?? '예외 값', lineOf(node));
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
      (ts.isPropertyAccessExpression(node.left) || ts.isElementAccessExpression(node.left))) {
      add('write', showExpression(node.left) ?? '속성 또는 인덱스', lineOf(node));
    }
    ts.forEachChild(node, visit);
  };

  if (body) {
    if (!ts.isBlock(body)) add('return', showExpression(body) ?? '표현식', lineOf(body));
    visit(body);
  } else if (ts.isSourceFile(declaration)) {
    visit(declaration);
  }
  return documentation || facts.length ? { documentation, facts } : undefined;
}

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
const HTTP_CLIENTS = /^(fetch|request|apiRequest|requestJson|axios|ky|got|\$fetch|http|api|client)$/;
const SQL_TEXT = /^\s*(select|insert\s+into|update\s+\w+\s+set|delete\s+from|create\s+(table|index|view)|alter\s+table|with\s+\w+\s+as)\b/i;
const DB_METHODS = new Set(['prepare', 'query', 'exec', 'execute', 'run', 'transaction', 'findMany', 'findUnique', 'findFirst', 'insertOne', 'insertMany', 'updateOne', 'deleteOne', 'aggregate']);

/** 템플릿 경로 `/api/v1/projects/${slug}/graph` → `/api/v1/projects/:param/graph` */
function staticPath(node: ts.Expression | undefined): string | null {
  if (!node) return null;
  let text: string | null = null;
  if (ts.isStringLiteralLike(node)) text = node.text;
  else if (ts.isTemplateExpression(node)) {
    text = node.head.text + node.templateSpans.map((span) => `:param${span.literal.text}`).join('');
  }
  if (!text) return null;
  const clean = text.split('?')[0]!;
  return /^\/[\w\-./:*${}]*$/.test(clean) ? clean.replace(/\/+$/, '') || '/' : null;
}

function methodFromInit(node: ts.Expression | undefined): string | null {
  if (!node || !ts.isObjectLiteralExpression(node)) return null;
  for (const prop of node.properties) {
    if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'method' && ts.isStringLiteralLike(prop.initializer)) {
      return prop.initializer.text.toUpperCase();
    }
  }
  return null;
}

/** 파일 · 함수 본문의 역할 근거 (정적 AST만, 실행 순서는 추정하지 않는다) */
export interface TsCodeSignals {
  jsx: number;
  routes: string[];
  requests: string[];
  sqlStrings: number;
  dbCalls: number;
  testCalls: number;
  listen: boolean;
  renderRoot: boolean;
  argv: boolean;
  envReads: number;
  schemaDefs: number;
}

export function collectTsSignals(root: ts.Node, source: ts.SourceFile, stopAtFunctions = false): TsCodeSignals {
  const signals: TsCodeSignals = {
    jsx: 0, routes: [], requests: [], sqlStrings: 0, dbCalls: 0, testCalls: 0,
    listen: false, renderRoot: false, argv: false, envReads: 0, schemaDefs: 0,
  };
  const pushUnique = (list: string[], value: string) => {
    if (list.length < 40 && !list.includes(value)) list.push(value);
  };
  const visit = (node: ts.Node) => {
    if (stopAtFunctions && node !== root && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) signals.jsx += 1;
    if (ts.isStringLiteralLike(node) && SQL_TEXT.test(node.text)) signals.sqlStrings += 1;
    if (ts.isPropertyAccessExpression(node)) {
      const text = node.getText(source);
      if (text === 'process.argv') signals.argv = true;
      if (text.startsWith('process.env.') || text === 'import.meta.env') signals.envReads += 1;
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const args = node.arguments;
      if (ts.isPropertyAccessExpression(callee)) {
        const method = callee.name.text;
        const owner = callee.expression;
        const ownerName = ts.isIdentifier(owner) ? owner.text : ts.isPropertyAccessExpression(owner) ? owner.name.text : '';
        const firstPath = staticPath(args[0]);
        if (HTTP_METHODS.has(method) && firstPath && args.length > 1 && !HTTP_CLIENTS.test(ownerName)) {
          pushUnique(signals.routes, `${method.toUpperCase()} ${firstPath}`);
        } else if (HTTP_METHODS.has(method) && firstPath && HTTP_CLIENTS.test(ownerName)) {
          pushUnique(signals.requests, `${method.toUpperCase()} ${firstPath}`);
        }
        if (method === 'listen') signals.listen = true;
        if ((method === 'render' && /ReactDOM/.test(owner.getText(source))) || method === 'mount' && /createApp/.test(owner.getText(source))) signals.renderRoot = true;
        if (DB_METHODS.has(method) && args[0] && ts.isStringLiteralLike(args[0]) && SQL_TEXT.test(args[0].text)) signals.dbCalls += 1;
        if (DB_METHODS.has(method) && /^(db|database|prisma|knex|pool|conn|connection|client|tx|trx|repo|repository|collection|model)$/i.test(ownerName)) signals.dbCalls += 1;
        if (/^z$/.test(ownerName) && method === 'object') signals.schemaDefs += 1;
      } else if (ts.isIdentifier(callee)) {
        const name = callee.text;
        if (name === 'createRoot' || name === 'hydrateRoot') signals.renderRoot = true;
        if (/^(describe|it|test|suite|beforeEach|afterEach|beforeAll|afterAll)$/.test(name)) signals.testCalls += 1;
        if (HTTP_CLIENTS.test(name)) {
          const path = staticPath(args[0]);
          if (path) pushUnique(signals.requests, `${methodFromInit(args[1]) ?? 'GET'} ${path}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return signals;
}

export class TypeScriptAnalyzer implements LanguageAnalyzer {
  public readonly id = 'typescript';

  public supports(file: ScannedFile): boolean {
    return TS_JS_EXTS.has(file.extension);
  }

  public async analyze(
    files: ScannedFile[],
    context: AnalyzerContext,
  ): Promise<{ nodes: AnalyzedNode[]; edges: AnalyzedEdge[] }> {
    const nodes: AnalyzedNode[] = [];
    const edges: AnalyzedEdge[] = [];

    const aliases = loadTsPathAliases(context.rootPath);
    const workspacePkgMap = loadWorkspacePackageMap(context.rootPath, context.allFiles);
    const parsedByPath = new Map<string, ParsedFileInfo>();

    // Pass 1: 파일·심볼·import/export/상속 추출
    for (const file of files) {
      const scriptKind =
        file.extension === '.tsx'
          ? ts.ScriptKind.TSX
          : file.extension === '.jsx'
            ? ts.ScriptKind.JSX
            : file.extension.startsWith('.j') || file.extension === '.mjs' || file.extension === '.cjs'
              ? ts.ScriptKind.JS
              : ts.ScriptKind.TS;

      const sourceFile = ts.createSourceFile(
        file.relativePath,
        file.content,
        ts.ScriptTarget.Latest,
        true,
        scriptKind,
      );

      const fileKey = makeFileKey(file.relativePath);
      const dirPosix = path.posix.dirname(file.relativePath);
      const parentKey = dirPosix === '.' ? file.categoryKey : makeDirKey(dirPosix);

      const totalLines = file.content.split(/\r?\n/).length;
      nodes.push({
        canonicalKey: fileKey,
        kind: 'file',
        name: path.posix.basename(file.relativePath),
        filePath: file.relativePath,
        parentKey,
        categoryKey: file.categoryKey,
        language: file.language,
        startLine: 1,
        endLine: totalLines,
        signature: null,
        exported: false,
        contentHash: file.contentHash,
        metadata: {
          sizeBytes: file.sizeBytes,
          codeOverview: codeOverview(sourceFile, sourceFile),
          signals: { ...collectTsSignals(sourceFile, sourceFile), shebang: file.content.startsWith('#!') },
        },
      });
      const fileNode = nodes[nodes.length - 1]!;
      const externalImports = new Set<string>();

      const info: ParsedFileInfo = {
        file,
        sourceFile,
        fileKey,
        localSymbols: new Map(),
        classMethods: new Map(),
        namedImports: new Map(),
        namespaceImports: new Map(),
        defaultImports: new Map(),
      };
      parsedByPath.set(file.relativePath, info);

      for (const stmt of sourceFile.statements) {
        // Import declarations
        if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
          const specifier = stmt.moduleSpecifier.text;
          const targetPath = resolveImportSpecifier(
            file.relativePath,
            specifier,
            context.fileByPath,
            aliases,
            workspacePkgMap,
          );
          if (!targetPath && !specifier.startsWith('.')) externalImports.add(specifier);
          if (targetPath) {
            edges.push({
              sourceKey: fileKey,
              targetKey: makeFileKey(targetPath),
              kind: 'imports',
              resolution: 'resolved_import',
              metadata: { specifier },
            });

            const clause = stmt.importClause;
            if (clause?.name) {
              info.defaultImports.set(clause.name.text, targetPath);
            }
            if (clause?.namedBindings) {
              if (ts.isNamespaceImport(clause.namedBindings)) {
                info.namespaceImports.set(clause.namedBindings.name.text, targetPath);
              } else if (ts.isNamedImports(clause.namedBindings)) {
                for (const elem of clause.namedBindings.elements) {
                  const localName = elem.name.text;
                  const importedName = elem.propertyName?.text ?? localName;
                  info.namedImports.set(localName, { targetFilePath: targetPath, importedName });
                }
              }
            }
          }
          continue;
        }

        // Re-exports: export ... from './x'
        if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
          const specifier = stmt.moduleSpecifier.text;
          const targetPath = resolveImportSpecifier(
            file.relativePath,
            specifier,
            context.fileByPath,
            aliases,
            workspacePkgMap,
          );
          if (targetPath) {
            edges.push({
              sourceKey: fileKey,
              targetKey: makeFileKey(targetPath),
              kind: 'exports',
              resolution: 'resolved_import',
              metadata: { specifier },
            });
          }
          continue;
        }

        // Class declarations
        if (ts.isClassDeclaration(stmt) && stmt.name) {
          const className = stmt.name.text;
          const classKey = makeSymbolKey(file.relativePath, className);
          const span = getLineSpan(sourceFile, stmt);
          const exported = hasExportModifier(stmt);

          info.localSymbols.set(className, classKey);
          const methodMap = new Map<string, string>();
          info.classMethods.set(className, methodMap);

          nodes.push({
            canonicalKey: classKey,
            kind: 'class',
            name: className,
            filePath: file.relativePath,
            parentKey: fileKey,
            categoryKey: file.categoryKey,
            language: file.language,
            startLine: span.startLine,
            endLine: span.endLine,
            signature: `class ${className}`,
            exported,
            contentHash: hashSnippet(stmt.getText(sourceFile)),
            metadata: { codeOverview: codeOverview(stmt, sourceFile) },
          });

          edges.push({
            sourceKey: fileKey,
            targetKey: classKey,
            kind: 'contains',
            resolution: 'exact',
          });

          for (const member of stmt.members) {
            if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name)) {
              const methodName = member.name.text;
              const methodKey = makeSymbolKey(file.relativePath, `${className}.${methodName}`);
              const mSpan = getLineSpan(sourceFile, member);
              methodMap.set(methodName, methodKey);

              nodes.push({
                canonicalKey: methodKey,
                kind: 'method',
                name: `${className}.${methodName}`,
                filePath: file.relativePath,
                parentKey: classKey,
                categoryKey: file.categoryKey,
                language: file.language,
                startLine: mSpan.startLine,
                endLine: mSpan.endLine,
                signature: buildFunctionSignature(
                  `${className}.${methodName}`,
                  member.parameters,
                  member.type,
                  sourceFile,
                ),
                exported,
                contentHash: hashSnippet(member.getText(sourceFile)),
                metadata: { codeOverview: codeOverview(member, sourceFile, member.body) },
              });

              edges.push({
                sourceKey: classKey,
                targetKey: methodKey,
                kind: 'contains',
                resolution: 'exact',
              });
            }
          }
          continue;
        }

        // Interface declarations
        if (ts.isInterfaceDeclaration(stmt)) {
          const ifaceName = stmt.name.text;
          const ifaceKey = makeSymbolKey(file.relativePath, ifaceName);
          const span = getLineSpan(sourceFile, stmt);
          info.localSymbols.set(ifaceName, ifaceKey);

          nodes.push({
            canonicalKey: ifaceKey,
            kind: 'interface',
            name: ifaceName,
            filePath: file.relativePath,
            parentKey: fileKey,
            categoryKey: file.categoryKey,
            language: file.language,
            startLine: span.startLine,
            endLine: span.endLine,
            signature: `interface ${ifaceName}`,
            exported: hasExportModifier(stmt),
            contentHash: hashSnippet(stmt.getText(sourceFile)),
            metadata: { codeOverview: codeOverview(stmt, sourceFile) },
          });

          edges.push({
            sourceKey: fileKey,
            targetKey: ifaceKey,
            kind: 'contains',
            resolution: 'exact',
          });
          continue;
        }

        // Function declarations
        if (ts.isFunctionDeclaration(stmt) && stmt.name) {
          const fnName = stmt.name.text;
          const fnKey = makeSymbolKey(file.relativePath, fnName);
          const span = getLineSpan(sourceFile, stmt);
          info.localSymbols.set(fnName, fnKey);

          nodes.push({
            canonicalKey: fnKey,
            kind: 'function',
            name: fnName,
            filePath: file.relativePath,
            parentKey: fileKey,
            categoryKey: file.categoryKey,
            language: file.language,
            startLine: span.startLine,
            endLine: span.endLine,
            signature: buildFunctionSignature(fnName, stmt.parameters, stmt.type, sourceFile),
            exported: hasExportModifier(stmt),
            contentHash: hashSnippet(stmt.getText(sourceFile)),
            metadata: { codeOverview: codeOverview(stmt, sourceFile, stmt.body) },
          });

          edges.push({
            sourceKey: fileKey,
            targetKey: fnKey,
            kind: 'contains',
            resolution: 'exact',
          });
          continue;
        }

        // Arrow/Function expression top-level const declarations: export const foo = (...) => ...
        if (ts.isVariableStatement(stmt)) {
          const exported = hasExportModifier(stmt);
          for (const decl of stmt.declarationList.declarations) {
            if (
              ts.isIdentifier(decl.name) &&
              decl.initializer &&
              (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
            ) {
              const fnName = decl.name.text;
              const fnKey = makeSymbolKey(file.relativePath, fnName);
              const span = getLineSpan(sourceFile, decl);
              info.localSymbols.set(fnName, fnKey);

              nodes.push({
                canonicalKey: fnKey,
                kind: 'function',
                name: fnName,
                filePath: file.relativePath,
                parentKey: fileKey,
                categoryKey: file.categoryKey,
                language: file.language,
                startLine: span.startLine,
                endLine: span.endLine,
                signature: buildFunctionSignature(
                  fnName,
                  decl.initializer.parameters,
                  decl.initializer.type,
                  sourceFile,
                ),
                exported,
                contentHash: hashSnippet(decl.getText(sourceFile)),
                metadata: { codeOverview: codeOverview(stmt, sourceFile, decl.initializer.body) },
              });

              edges.push({
                sourceKey: fileKey,
                targetKey: fnKey,
                kind: 'contains',
                resolution: 'exact',
              });
            }
          }
        }
      }
      if (externalImports.size) fileNode.metadata = { ...fileNode.metadata, externalImports: [...externalImports].slice(0, 60) };
    }

    // Pass 2: 정적 확인 가능한 상속(extends/implements) 및 함수 호출(calls) 해석
    const nodeByKey = new Map(nodes.map((n) => [n.canonicalKey, n]));
    // 함수 · 메서드 본문 단위 데이터 근거 (API 요청 · 엔드포인트 · SQL/DB 접근)
    const attachSymbolSignals = (info: ParsedFileInfo, key: string, body: ts.Node) => {
      const node = nodeByKey.get(key);
      if (!node) return;
      const sig = collectTsSignals(body, info.sourceFile, true);
      const flow = {
        ...(sig.routes.length ? { routes: sig.routes } : {}),
        ...(sig.requests.length ? { requests: sig.requests } : {}),
        ...(sig.sqlStrings || sig.dbCalls ? { dbAccess: sig.sqlStrings + sig.dbCalls } : {}),
      };
      if (Object.keys(flow).length) node.metadata = { ...node.metadata, dataFlow: flow };
    };
    const argText = (arg: ts.Expression) => showExpression(arg)?.slice(0, 48) ?? '…';
    const callMeta = (info: ParsedFileInfo, call: ts.CallExpression) => ({
      line: info.sourceFile.getLineAndCharacterOfPosition(call.getStart(info.sourceFile)).line + 1,
      ...(call.arguments.length ? { args: call.arguments.slice(0, 4).map(argText) } : {}),
    });
    const resolveSymbolReference = (
      info: ParsedFileInfo,
      identName: string,
    ): { key: string; resolution: 'exact' | 'resolved_import' } | null => {
      const local = info.localSymbols.get(identName);
      if (local) return { key: local, resolution: 'exact' };

      const named = info.namedImports.get(identName);
      if (named) {
        const targetInfo = parsedByPath.get(named.targetFilePath);
        const targetSym = targetInfo?.localSymbols.get(named.importedName);
        if (targetSym) return { key: targetSym, resolution: 'resolved_import' };
      }

      return null;
    };

    const collectStaticCalls = (
      info: ParsedFileInfo,
      callerKey: string,
      bodyNode: ts.Node,
      enclosingClassName?: string,
    ): void => {
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
          const expr = node.expression;

          // 1) 직접 식별자 호출: foo(...)
          if (ts.isIdentifier(expr)) {
            const resolved = resolveSymbolReference(info, expr.text);
            if (resolved) {
              edges.push({
                sourceKey: callerKey,
                targetKey: resolved.key,
                kind: 'calls',
                resolution: resolved.resolution,
                metadata: callMeta(info, node),
              });
            }
          }
          // 2) this.method(...) 또는 namespaceImport.fn(...)
          else if (ts.isPropertyAccessExpression(expr)) {
            const propName = expr.name.text;
            if (expr.expression.kind === ts.SyntaxKind.ThisKeyword && enclosingClassName) {
              const methodKey = info.classMethods.get(enclosingClassName)?.get(propName);
              if (methodKey) {
                edges.push({
                  sourceKey: callerKey,
                  targetKey: methodKey,
                  kind: 'calls',
                  resolution: 'exact',
                  metadata: callMeta(info, node),
                });
              }
            } else if (ts.isIdentifier(expr.expression)) {
              const nsTargetPath = info.namespaceImports.get(expr.expression.text);
              if (nsTargetPath) {
                const targetSym = parsedByPath.get(nsTargetPath)?.localSymbols.get(propName);
                if (targetSym) {
                  edges.push({
                    sourceKey: callerKey,
                    targetKey: targetSym,
                    kind: 'calls',
                    resolution: 'resolved_import',
                    metadata: callMeta(info, node),
                  });
                }
              }
            }
          }
        }
        ts.forEachChild(node, visit);
      };

      visit(bodyNode);
      attachSymbolSignals(info, callerKey, bodyNode);
    };

    for (const info of parsedByPath.values()) {
      for (const stmt of info.sourceFile.statements) {
        if (ts.isClassDeclaration(stmt) && stmt.name) {
          const className = stmt.name.text;
          const classKey = makeSymbolKey(info.file.relativePath, className);

          // Heritage clauses (extends / implements)
          for (const clause of stmt.heritageClauses ?? []) {
            const edgeKind =
              clause.token === ts.SyntaxKind.ExtendsKeyword ? 'extends' : 'implements';
            for (const typeExpr of clause.types) {
              if (ts.isIdentifier(typeExpr.expression)) {
                const resolved = resolveSymbolReference(info, typeExpr.expression.text);
                if (resolved) {
                  edges.push({
                    sourceKey: classKey,
                    targetKey: resolved.key,
                    kind: edgeKind,
                    resolution: resolved.resolution,
                  });
                }
              }
            }
          }

          for (const member of stmt.members) {
            if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name) && member.body) {
              const methodKey = makeSymbolKey(
                info.file.relativePath,
                `${className}.${member.name.text}`,
              );
              collectStaticCalls(info, methodKey, member.body, className);
            }
          }
        } else if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
          const fnKey = makeSymbolKey(info.file.relativePath, stmt.name.text);
          collectStaticCalls(info, fnKey, stmt.body);
        } else if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (
              ts.isIdentifier(decl.name) &&
              decl.initializer &&
              (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
            ) {
              const fnKey = makeSymbolKey(info.file.relativePath, decl.name.text);
              collectStaticCalls(info, fnKey, decl.initializer.body);
            }
          }
        }
      }
    }

    return { nodes, edges };
  }
}
