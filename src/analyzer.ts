import ts from 'typescript';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type NodeKind = 'file' | 'module' | 'function' | 'class' | 'method' | 'component';
export type EdgeKind = 'imports' | 'calls' | 'renders';

export interface NodeRec {
  kind: NodeKind;
  name: string;
  qualifiedName: string;
  filePath: string | null;
  parent: string | null; // qualifiedName of parent node
  startLine: number | null;
  endLine: number | null;
  exported: boolean;
  signature: string | null;
}

export interface EdgeRec {
  kind: EdgeKind;
  source: string; // qualifiedName
  target: string; // qualifiedName
  line: number;
  count: number;
  detail: string | null;
}

export interface AnalysisStats {
  files: number;
  symbols: number;
  importEdges: number;
  callEdges: number;
  renderEdges: number;
  /** Call sites whose target could not be statically resolved to a project symbol (library, dynamic, any-typed...). */
  unlinkedCalls: number;
  unresolvedImports: number;
  durationMs: number;
}

export interface AnalysisResult {
  nodes: NodeRec[];
  edges: EdgeRec[];
  stats: AnalysisStats;
}

const SOURCE_EXT = /\.(tsx?|jsx?|mjs|cjs|mts|cts)$/i;
const SKIP = /(\.d\.[mc]?ts$|\.min\.js$)/i;

/** Source files known to Git (tracked + untracked-not-ignored), relative to root. Read-only. */
export function listSourceFiles(root: string): string[] {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    maxBuffer: 256 * 1024 * 1024,
  }).toString('utf8');
  const files = new Set(
    out.split('\0').filter((f) => f && SOURCE_EXT.test(f) && !SKIP.test(f) && fs.existsSync(path.join(root, f))),
  );
  return [...files].sort();
}

function compilerOptions(root: string): ts.CompilerOptions {
  const base: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.Preserve,
  };
  const configPath = path.join(root, 'tsconfig.json');
  let options = base;
  if (fs.existsSync(configPath)) {
    const read = ts.readConfigFile(configPath, ts.sys.readFile);
    if (!read.error) options = { ...base, ...ts.parseJsonConfigFileContent(read.config, ts.sys, root).options };
  }
  return { ...options, allowJs: true, checkJs: false, noEmit: true, skipLibCheck: true, types: [] };
}

function bareModuleName(spec: string): string {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function containsJsx(node: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node) => {
    if (found) return;
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) found = true;
    else ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

/** `memo(() => ...)`, `forwardRef(function ...)` -> the wrapped function. */
function unwrapFunction(expr: ts.Expression | undefined): ts.FunctionLikeDeclaration | undefined {
  while (expr && (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)))
    expr = expr.expression;
  if (!expr) return undefined;
  if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) return expr;
  if (ts.isCallExpression(expr) && expr.arguments.length > 0) return unwrapFunction(expr.arguments[0]);
  return undefined;
}

export function analyzeProject(root: string): AnalysisResult {
  const started = Date.now();
  const relFiles = listSourceFiles(root);
  const options = compilerOptions(root);
  const program = ts.createProgram({ rootNames: relFiles.map((f) => path.join(root, f)), options });
  const checker = program.getTypeChecker();

  const canon = (p: string) => {
    const n = path.resolve(p).replace(/\\/g, '/');
    return ts.sys.useCaseSensitiveFileNames ? n : n.toLowerCase();
  };
  const relOf = new Map<string, string>(); // canonical abs path -> rel path
  for (const f of relFiles) relOf.set(canon(path.join(root, f)), f);

  const nodes = new Map<string, NodeRec>();
  const declMap = new Map<ts.Node, NodeRec>();
  const edges = new Map<string, EdgeRec>();
  const stats = { unlinkedCalls: 0, unresolvedImports: 0 };

  const sourceFiles = program.getSourceFiles().filter((sf) => relOf.has(canon(sf.fileName)));

  const lineOf = (sf: ts.SourceFile, pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;

  function addNode(rec: NodeRec): NodeRec {
    let qn = rec.qualifiedName;
    if (nodes.has(qn)) qn = `${qn}@${rec.startLine}`;
    const r = { ...rec, qualifiedName: qn };
    nodes.set(qn, r);
    return r;
  }

  function addEdge(kind: EdgeKind, source: NodeRec, target: NodeRec, line: number, detail: string | null = null) {
    const key = `${kind}|${source.qualifiedName}|${target.qualifiedName}`;
    const e = edges.get(key);
    if (e) {
      e.count++;
      if (detail && !(e.detail ?? '').split(', ').includes(detail)) e.detail = e.detail ? `${e.detail}, ${detail}` : detail;
    } else edges.set(key, { kind, source: source.qualifiedName, target: target.qualifiedName, line, count: 1, detail });
  }

  function signatureOf(sf: ts.SourceFile, name: string, fn: ts.SignatureDeclarationBase | undefined): string | null {
    if (!fn) return null;
    const sig = `${name}(${fn.parameters.map((p) => p.getText(sf)).join(', ')})${fn.type ? `: ${fn.type.getText(sf)}` : ''}`;
    return sig.replace(/\s+/g, ' ').slice(0, 300);
  }

  // ---- Pass 1: declarations ----
  const fileNode = new Map<ts.SourceFile, NodeRec>();
  for (const sf of sourceFiles) {
    const rel = relOf.get(canon(sf.fileName))!;
    const fileRec = addNode({
      kind: 'file', name: path.posix.basename(rel), qualifiedName: rel, filePath: rel, parent: null,
      startLine: 1, endLine: sf.getLineAndCharacterOfPosition(sf.end).line + 1, exported: false, signature: null,
    });
    fileNode.set(sf, fileRec);

    const symbol = (
      decl: ts.Node, name: string, kind: NodeKind, fn: ts.SignatureDeclarationBase | undefined, parent: NodeRec, exported: boolean,
    ) => {
      const rec = addNode({
        kind, name,
        qualifiedName: parent.kind === 'file' ? `${rel}#${name}` : `${parent.qualifiedName}.${name}`,
        filePath: rel, parent: parent.qualifiedName,
        startLine: lineOf(sf, decl.getStart(sf)), endLine: lineOf(sf, decl.end),
        exported, signature: signatureOf(sf, name, fn),
      });
      declMap.set(decl, rec);
      return rec;
    };
    const overloads = new Map<string, NodeRec>();
    const hasExport = (n: ts.Node) =>
      ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

    for (const stmt of sf.statements) {
      if (ts.isFunctionDeclaration(stmt)) {
        const name = stmt.name?.text ?? 'default';
        const existing = overloads.get(`${rel}#${name}`);
        if (existing) { declMap.set(stmt, existing); continue; } // overload signatures share one node
        const kind = /^[A-Z]/.test(name) && containsJsx(stmt) ? 'component' : 'function';
        overloads.set(`${rel}#${name}`, symbol(stmt, name, kind, stmt, fileRec, hasExport(stmt)));
      } else if (ts.isClassDeclaration(stmt)) {
        const name = stmt.name?.text ?? 'default';
        const isComp = !!stmt.heritageClauses?.some((h) => /Component\b/.test(h.getText(sf))) && containsJsx(stmt);
        const cls = symbol(stmt, name, isComp ? 'component' : 'class', undefined, fileRec, hasExport(stmt));
        for (const m of stmt.members) {
          if (!m.name || !(ts.isIdentifier(m.name) || ts.isPrivateIdentifier(m.name) || ts.isStringLiteral(m.name))) continue;
          const mName = m.name.text;
          if (ts.isMethodDeclaration(m)) {
            const key = `${cls.qualifiedName}.${mName}`;
            const ex = overloads.get(key);
            if (ex) { declMap.set(m, ex); continue; }
            overloads.set(key, symbol(m, mName, 'method', m, cls, false));
          } else if (ts.isPropertyDeclaration(m)) {
            const fn = unwrapFunction(m.initializer);
            if (fn) symbol(m, mName, 'method', fn, cls, false);
          }
        }
        // constructors have no name node; handle separately
        for (const m of stmt.members) {
          if (ts.isConstructorDeclaration(m) && m.body) symbol(m, 'constructor', 'method', m, cls, false);
        }
      } else if (ts.isVariableStatement(stmt)) {
        for (const d of stmt.declarationList.declarations) {
          if (!ts.isIdentifier(d.name)) continue;
          const fn = unwrapFunction(d.initializer);
          if (!fn) continue;
          const name = d.name.text;
          const kind = /^[A-Z]/.test(name) && containsJsx(fn) ? 'component' : 'function';
          symbol(d, name, kind, fn, fileRec, hasExport(stmt));
        }
      } else if (ts.isExportAssignment(stmt)) {
        const fn = unwrapFunction(stmt.expression);
        if (fn) symbol(stmt, 'default', containsJsx(fn) ? 'component' : 'function', fn, fileRec, true);
      }
    }

    // Mark symbols exported via `export { x }` / `export default x`.
    const modSym = checker.getSymbolAtLocation(sf);
    if (modSym) {
      for (const exp of checker.getExportsOfModule(modSym)) {
        const target = exp.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exp) : exp;
        for (const d of target.declarations ?? []) {
          const rec = declMap.get(d);
          if (rec && rec.filePath === rel) rec.exported = true;
        }
      }
    }
  }

  // ---- Pass 2: relationships ----
  const resolveCache = new Map<string, string | null>();
  function resolveModule(spec: string, sf: ts.SourceFile): NodeRec | null {
    const key = `${path.dirname(sf.fileName)}|${spec}`;
    let resolved = resolveCache.get(key);
    if (resolved === undefined) {
      const r = ts.resolveModuleName(spec, sf.fileName, options, ts.sys).resolvedModule;
      resolved = r ? canon(r.resolvedFileName) : null;
      resolveCache.set(key, resolved);
    }
    if (resolved && relOf.has(resolved)) return nodes.get(relOf.get(resolved)!) ?? null;
    if (spec.startsWith('.') || spec.startsWith('/') || /^[a-zA-Z]:/.test(spec)) {
      stats.unresolvedImports++;
      return null;
    }
    const name = bareModuleName(spec);
    const qn = `module:${name}`;
    return nodes.get(qn) ?? addNode({
      kind: 'module', name, qualifiedName: qn, filePath: null, parent: null,
      startLine: null, endLine: null, exported: false, signature: null,
    });
  }

  function resolveTarget(expr: ts.Node): NodeRec | undefined {
    let sym = checker.getSymbolAtLocation(expr);
    if (sym && sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
    for (const d of sym?.declarations ?? []) {
      const rec = declMap.get(d);
      if (rec) return rec;
    }
    return undefined;
  }

  function calleeName(expr: ts.Expression): ts.Node | undefined {
    while (ts.isParenthesizedExpression(expr) || ts.isNonNullExpression(expr)) expr = expr.expression;
    if (ts.isIdentifier(expr)) return expr;
    if (ts.isPropertyAccessExpression(expr)) return expr.name;
    return undefined; // element access, call results, etc. are dynamic: not linked
  }

  for (const sf of sourceFiles) {
    const fileRec = fileNode.get(sf)!;

    const importNames = (clause: ts.ImportClause | undefined): string | null => {
      if (!clause) return null;
      const names: string[] = [];
      if (clause.name) names.push(`default as ${clause.name.text}`);
      const nb = clause.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) names.push(`* as ${nb.name.text}`);
      if (nb && ts.isNamedImports(nb)) names.push(...nb.elements.map((e) => e.name.text));
      return (clause.isTypeOnly ? 'type ' : '') + names.join(', ');
    };

    const visit = (node: ts.Node, owner: NodeRec) => {
      const own = declMap.get(node);
      if (own && own.kind !== 'file') owner = own;

      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const target = resolveModule(node.moduleSpecifier.text, sf);
        const detail = ts.isImportDeclaration(node) ? importNames(node.importClause) : 're-export';
        if (target) addEdge('imports', fileRec, target, lineOf(sf, node.getStart(sf)), detail || 'side-effect');
      } else if (ts.isCallExpression(node)) {
        const line = lineOf(sf, node.getStart(sf));
        const arg = node.arguments[0];
        const isDynImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
        const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
        if (isDynImport || isRequire) {
          if (arg && ts.isStringLiteralLike(arg)) {
            const target = resolveModule(arg.text, sf);
            if (target) addEdge('imports', fileRec, target, line, isDynImport ? 'dynamic import()' : 'require()');
          }
        } else {
          const nameNode = calleeName(node.expression);
          const target = nameNode && resolveTarget(nameNode);
          if (target && target.kind !== 'file' && target.kind !== 'module') addEdge('calls', owner, target, line);
          else stats.unlinkedCalls++;
        }
      } else if (ts.isNewExpression(node)) {
        const nameNode = calleeName(node.expression);
        const target = nameNode && resolveTarget(nameNode);
        if (target && (target.kind === 'class' || target.kind === 'component')) addEdge('calls', owner, target, lineOf(sf, node.getStart(sf)), 'new');
        else stats.unlinkedCalls++;
      } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName;
        const nameNode = ts.isPropertyAccessExpression(tag) ? tag.name : tag;
        if (!(ts.isIdentifier(nameNode) && /^[a-z]/.test(nameNode.text))) {
          const target = resolveTarget(nameNode);
          if (target && target.kind !== 'file' && target.kind !== 'module') addEdge('renders', owner, target, lineOf(sf, node.getStart(sf)));
        }
      }
      ts.forEachChild(node, (c) => visit(c, owner));
    };
    visit(sf, fileRec);
  }

  const nodeList = [...nodes.values()];
  const edgeList = [...edges.values()];
  return {
    nodes: nodeList,
    edges: edgeList,
    stats: {
      files: sourceFiles.length,
      symbols: nodeList.filter((n) => n.kind !== 'file' && n.kind !== 'module').length,
      importEdges: edgeList.filter((e) => e.kind === 'imports').length,
      callEdges: edgeList.filter((e) => e.kind === 'calls').length,
      renderEdges: edgeList.filter((e) => e.kind === 'renders').length,
      unlinkedCalls: stats.unlinkedCalls,
      unresolvedImports: stats.unresolvedImports,
      durationMs: Date.now() - started,
    },
  };
}
