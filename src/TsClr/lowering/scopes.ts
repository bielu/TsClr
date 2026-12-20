/**
 * Which variables a piece of a function declares, and giving them other names.
 *
 * .NET has one set of locals per method, so a variable of a block, loop or handler gets a name of its own here. After that a
 * name that is declared anywhere in a function, outside the functions in it, belongs to the whole function.
 */

import type { IRExpression, IRParam, IRStatement } from "../ir/nodes";
import { fieldValues } from "../ir/nodes";

/** Adds the names that a statement declares, without those inside nested functions */
export function collectDeclarations(stmt: IRStatement, scope: Set<string>): void {
  if (!stmt) return;
  switch (stmt.kind) {
    case "VarDecl":
      scope.add(stmt.name);
      break;
    case "FunctionDecl":
      scope.add(stmt.name);
      break;
    case "ClassDecl":
      scope.add(stmt.name);
      if (stmt.superClass) scope.add(`$super_${stmt.name}`);
      break;
    case "Block":
      for (const s of stmt.body) collectDeclarations(s, scope);
      break;
    case "If":
      collectDeclarations(stmt.then, scope);
      if (stmt.else_) collectDeclarations(stmt.else_, scope);
      break;
    case "While":
    case "DoWhile":
      collectDeclarations(stmt.body, scope);
      break;
    case "For":
      if (stmt.init) collectDeclarations(stmt.init, scope);
      collectDeclarations(stmt.body, scope);
      break;
    case "ForOf":
      scope.add(stmt.variable);
      collectDeclarations(stmt.body, scope);
      break;
    case "TryCatchFinally":
      for (const s of stmt.tryBlock) collectDeclarations(s, scope);
      if (stmt.catchParam) scope.add(stmt.catchParam);
      if (stmt.catchBlock) for (const s of stmt.catchBlock) collectDeclarations(s, scope);
      if (stmt.finallyBlock) for (const s of stmt.finallyBlock) collectDeclarations(s, scope);
      break;
  }
}

/** The default values of the parameters, which run in the function before its body, followed by the body */
export function defaultsAndBody(fn: { params: { defaultValue?: IRExpression | null }[]; body: IRStatement[] }): IRStatement[] {
  return [...fn.params.flatMap((p): IRStatement[] => p.defaultValue ? [{ kind: "ExpressionStmt", expression: p.defaultValue }] : []), ...fn.body];
}

/** Renames variables where they are declared and used, except in nested functions that declare the name themselves */
export function renameLocals(node: any, renames: Map<string, string>): void {
  if (!node || typeof node !== "object" || renames.size === 0) return;
  if (Array.isArray(node.params) && Array.isArray(node.body)) {
    const without = (own: Set<string>) => new Map([...renames].filter(([name]) => !own.has(name)));
    const own = new Set<string>(node.params.map((p: IRParam) => p.name));
    // A default value does not see what the body declares
    const outsideBody = without(own);
    for (const p of node.params) renameLocals(p.defaultValue, outsideBody);
    for (const s of node.body) collectDeclarations(s, own);
    const insideBody = without(own);
    for (const s of node.body) renameLocals(s, insideBody);
    if (node.kind === "FunctionDecl") node.name = renames.get(node.name) ?? node.name;
    renameLocals(node.computedKey, renames);
    return;
  }
  if (node.kind === "Identifier" || node.kind === "VarDecl" || node.kind === "FunctionDecl" || node.kind === "ClassDecl") {
    node.name = renames.get(node.name) ?? node.name;
  }
  if (node.kind === "ForOf") node.variable = renames.get(node.variable) ?? node.variable;
  if (node.kind === "TryCatchFinally" && node.catchParam) node.catchParam = renames.get(node.catchParam) ?? node.catchParam;
  for (const child of fieldValues(node)) renameLocals(child, renames);
}

/** The `let` and `const` declarations that belong to the block made of these statements. Inner blocks have names of their own by now. */
function blockDeclarations(statements: (IRStatement | null)[]): Extract<IRStatement, { kind: "VarDecl" }>[] {
  return statements.flatMap(s => {
    if (s?.kind === "VarDecl") return (s.declKind === "let" || s.declKind === "const") && !s.blockScoped ? [s] : [];
    if (s?.kind === "Block") return blockDeclarations(s.body); // `const a = 1, b = 2`
    return s?.kind === "TryCatchFinally" ? blockDeclarations(s.tryBlock) : []; // what follows a `using`
  });
}

/** Gives what a block declares names of its own, in the block and in `alsoIn`, which is in its scope too */
export function separateBlock(statements: (IRStatement | null)[], rename: (name: string) => string, alsoIn: (IRStatement | IRExpression | null)[] = []): Extract<IRStatement, { kind: "VarDecl" }>[] {
  const declarations = blockDeclarations(statements);
  const renames = new Map(declarations.map(d => [d.name, rename(d.name)]));
  for (const node of [...statements, ...alsoIn]) renameLocals(node, renames);
  return declarations;
}

/**
 * The variables of a module that are static fields: those declared at its top level, and a `var` inside a statement there if
 * a function or class of the module uses it. Every other variable of a block is a local of the module's initialiser, which
 * closures capture as they do those of a function.
 */
export function moduleVariables(body: IRStatement[]): { name: string; isLexical: boolean }[] {
  const found = new Map<string, boolean>();
  const inStatements = new Set<string>();
  const visit = (stmt: IRStatement | null, depth: number): void => {
    if (!stmt) return;
    if (stmt.kind === "VarDecl") {
      const isLexical = stmt.declKind === "let" || stmt.declKind === "const";
      if (depth > 1) { if (!isLexical) inStatements.add(stmt.name); }
      else if (!stmt.blockScoped && !found.has(stmt.name)) found.set(stmt.name, isLexical);
      return;
    }
    // `const a = 1, b = 2` is a block, one level down
    if (stmt.kind === "Block") { for (const s of stmt.body) visit(s, depth + 1); return; }
    if (stmt.kind === "FunctionDecl" || stmt.kind === "ClassDecl" || stmt.kind === "ExpressionStmt") return;
    // The variable of a `for (const x of ...)` has a name with a $, which no `var` has
    if (stmt.kind === "ForOf" && !stmt.variable.startsWith("$")) inStatements.add(stmt.variable);
    for (const child of fieldValues(stmt).flat()) if (child && typeof child === "object") visit(child, 2);
  };
  for (const stmt of body) visit(stmt, 0);

  const read = new Set<string>();
  const collect = (node: any): void => {
    if (!node || typeof node !== "object") return;
    if (node.kind === "Identifier") read.add(node.name);
    for (const child of fieldValues(node)) collect(child);
  };
  if (inStatements.size > 0) for (const stmt of body) if (stmt?.kind === "FunctionDecl" || stmt?.kind === "ClassDecl") collect(stmt);
  for (const name of inStatements) if (read.has(name) && !found.has(name)) found.set(name, false);
  return [...found].map(([name, isLexical]) => ({ name, isLexical }));
}
