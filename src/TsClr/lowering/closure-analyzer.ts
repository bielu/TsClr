/**
 * Closure analysis: detect captured variables and annotate IR functions.
 * Spec reference: 03-runtime-library.md §4
 *
 * Strategy: for each function scope, find variables that are:
 * 1. Referenced inside the function
 * 2. Declared in an outer scope
 *
 * These are "captures". The outer scope promotes them to a shared
 * closure environment (JSValue[] array), and inner functions receive
 * a reference to this array.
 */

import type { IRStatement, IRExpression, IRFunctionDecl, IRModule, IRParam } from "../ir/nodes";

export interface ClosureInfo {
  /** Variables captured by this function from outer scopes */
  captures: string[];
  /** Variables declared in this function that are captured by inner functions */
  promoted: string[];
}

/**
 * Analyze an IR module and annotate functions with closure capture info.
 * Mutates IRFunctionDecl.closureCaptures in place.
 */
export function analyzeClosures(mod: IRModule): void {
  // Build scope tree and analyze
  const moduleScope = new Set<string>();

  // Collect module-level declarations
  for (const stmt of mod.body) {
    collectDeclarations(stmt, moduleScope);
  }

  // Module-level function and class declarations are always accessible via static fields.
  // They should NOT be treated as closure captures — add them to global names.
  const moduleLevelDecls = new Set<string>();
  function collectModuleLevelDecls(stmts: IRStatement[]) {
    for (const stmt of stmts) {
      if (stmt.kind === "FunctionDecl") moduleLevelDecls.add(stmt.name);
      if (stmt.kind === "ClassDecl") moduleLevelDecls.add(stmt.name);
      if (stmt.kind === "VarDecl") moduleLevelDecls.add(stmt.name);
      if (stmt.kind === "Block") collectModuleLevelDecls(stmt.body);
    }
  }
  collectModuleLevelDecls(mod.body);

  // Analyze each function in the module body
  for (const stmt of mod.body) {
    if (stmt.kind === "FunctionDecl") {
      analyzeFunctionClosures(stmt, moduleScope, moduleLevelDecls);


    }
    // Also walk top-level expressions for inline functions
    walkStatementsForFunctions(mod.body, moduleScope, moduleLevelDecls);
  }
}

function analyzeFunctionClosures(fn: IRFunctionDecl, outerScope: Set<string>, moduleLevelDecls: Set<string> = new Set()): void {
  const localScope = new Set<string>();

  // The function's own name is local to itself (for recursion)
  localScope.add(fn.name);

  // 'this' is implicitly local to every non-arrow function
  if (!fn.isArrow) {
    localScope.add("this");
  }

  // Parameters are local
  for (const p of fn.params) {
    localScope.add(p.name);
  }

  // Collect declared variables in the function body
  for (const stmt of fn.body) {
    collectDeclarations(stmt, localScope);
  }

  // Find references to outer variables
  const referenced = new Set<string>();
  for (const stmt of fn.body) {
    collectReferences(stmt, referenced);
  }

  // Captures = referenced AND declared in outer scope AND not locally declared AND not global
  // AND not a module-level function/class declaration (those are always static fields)
  const captures: string[] = [];
  for (const name of referenced) {
    if (!localScope.has(name) && !isGlobalName(name) && !moduleLevelDecls.has(name) && outerScope.has(name)) {
      captures.push(name);
    }
  }

  fn.closureCaptures = captures;

  // Recursively analyze nested functions
  const combinedScope = new Set([...outerScope, ...localScope]);
  walkStatementsForFunctions(fn.body, combinedScope, moduleLevelDecls);

  // Propagate: if any nested function captures a variable from an ancestor scope
  // (not our local scope), we must also capture it to relay it
  const nestedCaptures = collectNestedCaptures(fn.body);
  for (const name of nestedCaptures) {
    if (!localScope.has(name) && !fn.closureCaptures.includes(name) &&
        !isGlobalName(name) && !moduleLevelDecls.has(name) && outerScope.has(name)) {
      fn.closureCaptures.push(name);
    }
  }
}

function walkStatementsForFunctions(stmts: IRStatement[], outerScope: Set<string>, mld: Set<string> = new Set()): void {
  for (const stmt of stmts) walkStatementForFunctions(stmt, outerScope, mld);
}

function walkStatementForFunctions(stmt: IRStatement, outerScope: Set<string>, mld: Set<string> = new Set()): void {
  switch (stmt.kind) {
    case "Block": walkStatementsForFunctions(stmt.body, outerScope, mld); break;
    case "If":
      walkStatementForFunctions(stmt.then, outerScope, mld);
      if (stmt.else_) walkStatementForFunctions(stmt.else_, outerScope, mld); break;
    case "While": case "DoWhile": walkStatementForFunctions(stmt.body, outerScope, mld); break;
    case "For":
      if (stmt.init) walkStatementForFunctions(stmt.init, outerScope, mld);
      walkStatementForFunctions(stmt.body, outerScope, mld); break;
    case "ForOf": walkStatementForFunctions(stmt.body, outerScope, mld); break;
    case "ExpressionStmt": walkExpressionForFunctions(stmt.expression, outerScope, mld); break;
    case "VarDecl": if (stmt.init) walkExpressionForFunctions(stmt.init, outerScope, mld); break;
    case "Return": if (stmt.value) walkExpressionForFunctions(stmt.value, outerScope, mld); break;
    case "Throw": walkExpressionForFunctions(stmt.value, outerScope, mld); break;
    case "TryCatchFinally":
      walkStatementsForFunctions(stmt.tryBlock, outerScope, mld);
      if (stmt.catchBlock) walkStatementsForFunctions(stmt.catchBlock, outerScope, mld);
      if (stmt.finallyBlock) walkStatementsForFunctions(stmt.finallyBlock, outerScope, mld); break;
    case "FunctionDecl": analyzeFunctionClosures(stmt, outerScope, mld); break;
  }
}

function walkExpressionForFunctions(expr: IRExpression, outerScope: Set<string>, mld: Set<string> = new Set()): void {
  switch (expr.kind) {
    case "Function":
      // Treat like a FunctionDecl for analysis
      const fnDecl: IRFunctionDecl = {
        kind: "FunctionDecl",
        name: expr.name ?? "<anon>",
        params: expr.params,
        body: expr.body,
        isArrow: expr.isArrow,
        isGenerator: expr.isGenerator,
        isAsync: expr.isAsync,
        closureCaptures: [],
        strategy: expr.strategy,
      };
      analyzeFunctionClosures(fnDecl, outerScope, mld);
      expr.closureCaptures = fnDecl.closureCaptures;
      break;
    case "Call":
      walkExpressionForFunctions(expr.callee, outerScope, mld);
      if (expr.thisArg) walkExpressionForFunctions(expr.thisArg, outerScope, mld);
      for (const a of expr.args) walkExpressionForFunctions(a, outerScope, mld);
      break;
    case "BinaryOp":
      walkExpressionForFunctions(expr.left, outerScope, mld);
      walkExpressionForFunctions(expr.right, outerScope, mld);
      break;
    case "UnaryOp":
      walkExpressionForFunctions(expr.operand, outerScope, mld);
      break;
    case "Assignment":
      walkExpressionForFunctions(expr.target, outerScope, mld);
      walkExpressionForFunctions(expr.value, outerScope, mld);
      break;
    case "PropertyAccess":
      walkExpressionForFunctions(expr.object, outerScope, mld);
      break;
    case "ElementAccess":
      walkExpressionForFunctions(expr.object, outerScope, mld);
      walkExpressionForFunctions(expr.index, outerScope, mld);
      break;
    case "ObjectLiteral":
      for (const p of expr.properties) walkExpressionForFunctions(p.value, outerScope, mld);
      break;
    case "ArrayLiteral":
      for (const e of expr.elements) if (e) walkExpressionForFunctions(e, outerScope, mld);
      break;
    case "Conditional":
      walkExpressionForFunctions(expr.condition, outerScope, mld);
      walkExpressionForFunctions(expr.consequent, outerScope, mld);
      walkExpressionForFunctions(expr.alternate, outerScope, mld);
      break;
    case "Logical":
      walkExpressionForFunctions(expr.left, outerScope, mld);
      walkExpressionForFunctions(expr.right, outerScope, mld);
      break;
    case "TemplateLiteral":
      for (const e of expr.expressions) walkExpressionForFunctions(e, outerScope, mld);
      break;
    case "New":
      walkExpressionForFunctions(expr.callee, outerScope, mld);
      for (const a of expr.args) walkExpressionForFunctions(a, outerScope, mld);
      break;
  }
}

function collectDeclarations(stmt: IRStatement, scope: Set<string>): void {
  switch (stmt.kind) {
    case "VarDecl":
      scope.add(stmt.name);
      break;
    case "FunctionDecl":
      scope.add(stmt.name);
      break;
    case "ClassDecl":
      scope.add(stmt.name);
      break;
    case "Block":
      for (const s of stmt.body) collectDeclarations(s, scope);
      break;
    case "For":
      if (stmt.init) collectDeclarations(stmt.init, scope);
      break;
    case "ForOf":
      scope.add(stmt.variable);
      break;
  }
}

function collectReferences(stmt: IRStatement, refs: Set<string>): void {
  switch (stmt.kind) {
    case "ExpressionStmt":
      collectExprRefs(stmt.expression, refs);
      break;
    case "VarDecl":
      if (stmt.init) collectExprRefs(stmt.init, refs);
      break;
    case "Return":
      if (stmt.value) collectExprRefs(stmt.value, refs);
      break;
    case "If":
      collectExprRefs(stmt.condition, refs);
      collectReferences(stmt.then, refs);
      if (stmt.else_) collectReferences(stmt.else_, refs);
      break;
    case "While":
    case "DoWhile":
      collectExprRefs(stmt.condition, refs);
      collectReferences(stmt.body, refs);
      break;
    case "For":
      if (stmt.init) collectReferences(stmt.init, refs);
      if (stmt.condition) collectExprRefs(stmt.condition, refs);
      if (stmt.update) collectExprRefs(stmt.update, refs);
      collectReferences(stmt.body, refs);
      break;
    case "ForOf":
      collectExprRefs(stmt.iterable, refs);
      collectReferences(stmt.body, refs);
      break;
    case "Block":
      for (const s of stmt.body) collectReferences(s, refs);
      break;
    case "Throw":
      collectExprRefs(stmt.value, refs);
      break;
    case "TryCatchFinally":
      for (const s of stmt.tryBlock) collectReferences(s, refs);
      if (stmt.catchBlock) for (const s of stmt.catchBlock) collectReferences(s, refs);
      if (stmt.finallyBlock) for (const s of stmt.finallyBlock) collectReferences(s, refs);
      break;
  }
}

function collectExprRefs(expr: IRExpression, refs: Set<string>): void {
  switch (expr.kind) {
    case "Identifier":
      refs.add(expr.name);
      break;
    case "BinaryOp":
      collectExprRefs(expr.left, refs);
      collectExprRefs(expr.right, refs);
      break;
    case "UnaryOp":
      collectExprRefs(expr.operand, refs);
      break;
    case "Call":
      collectExprRefs(expr.callee, refs);
      if (expr.thisArg) collectExprRefs(expr.thisArg, refs);
      for (const a of expr.args) collectExprRefs(a, refs);
      break;
    case "PropertyAccess":
      collectExprRefs(expr.object, refs);
      break;
    case "ElementAccess":
      collectExprRefs(expr.object, refs);
      collectExprRefs(expr.index, refs);
      break;
    case "Assignment":
      collectExprRefs(expr.target, refs);
      collectExprRefs(expr.value, refs);
      break;
    case "ObjectLiteral":
      for (const p of expr.properties) collectExprRefs(p.value, refs);
      break;
    case "ArrayLiteral":
      for (const e of expr.elements) if (e) collectExprRefs(e, refs);
      break;
    case "Conditional":
      collectExprRefs(expr.condition, refs);
      collectExprRefs(expr.consequent, refs);
      collectExprRefs(expr.alternate, refs);
      break;
    case "Logical":
      collectExprRefs(expr.left, refs);
      collectExprRefs(expr.right, refs);
      break;
    case "TemplateLiteral":
      for (const e of expr.expressions) collectExprRefs(e, refs);
      break;
    case "Function":
      for (const s of expr.body) collectReferences(s, refs);
      break;
    case "New":
      collectExprRefs(expr.callee, refs);
      for (const a of expr.args) collectExprRefs(a, refs);
      break;
    case "UpdateOp":
      collectExprRefs(expr.operand, refs);
      break;
    case "Spread":
      collectExprRefs(expr.argument, refs);
      break;
    case "TypeOf":
      collectExprRefs(expr.operand, refs);
      break;
    case "InstanceOf":
      collectExprRefs(expr.left, refs);
      collectExprRefs(expr.right, refs);
      break;
  }
}

const GLOBAL_NAMES = new Set([
  "console", "Math", "globalThis", "undefined", "NaN", "Infinity",
  "isNaN", "isFinite", "parseInt", "parseFloat",
  "Object", "Array", "Function", "String", "Number", "Boolean",
  "Error", "TypeError", "RangeError", "ReferenceError",
  "JSON", "Date", "Map", "Set", "Promise", "Symbol",
  "true", "false", "null",
]);

function isGlobalName(name: string): boolean {
  return GLOBAL_NAMES.has(name);
}

/** Collect all closureCaptures from nested functions (direct children only) */
function collectNestedCaptures(stmts: IRStatement[]): string[] {
  const result: string[] = [];
  for (const stmt of stmts) {
    collectNestedCapturesStmt(stmt, result);
  }
  return result;
}

function collectNestedCapturesStmt(stmt: IRStatement, result: string[]): void {
  switch (stmt.kind) {
    case "ExpressionStmt":
      collectNestedCapturesExpr(stmt.expression, result);
      break;
    case "VarDecl":
      if (stmt.init) collectNestedCapturesExpr(stmt.init, result);
      break;
    case "Return":
      if (stmt.value) collectNestedCapturesExpr(stmt.value, result);
      break;
    case "Block":
      for (const s of stmt.body) collectNestedCapturesStmt(s, result);
      break;
    case "If":
      collectNestedCapturesStmt(stmt.then, result);
      if (stmt.else_) collectNestedCapturesStmt(stmt.else_, result);
      break;
    case "While":
    case "DoWhile":
      collectNestedCapturesStmt(stmt.body, result);
      break;
    case "For":
      if (stmt.init) collectNestedCapturesStmt(stmt.init, result);
      collectNestedCapturesStmt(stmt.body, result);
      break;
    case "ForOf":
      collectNestedCapturesStmt(stmt.body, result);
      break;
    case "FunctionDecl":
      for (const cap of stmt.closureCaptures) result.push(cap);
      break;
  }
}

function collectNestedCapturesExpr(expr: IRExpression, result: string[]): void {
  if (expr.kind === "Function") {
    for (const cap of expr.closureCaptures) result.push(cap);
  }
  // Recurse
  switch (expr.kind) {
    case "Call":
      collectNestedCapturesExpr(expr.callee, result);
      for (const a of expr.args) collectNestedCapturesExpr(a, result);
      break;
    case "BinaryOp":
      collectNestedCapturesExpr(expr.left, result);
      collectNestedCapturesExpr(expr.right, result);
      break;
    case "Assignment":
      collectNestedCapturesExpr(expr.value, result);
      break;
    case "ObjectLiteral":
      for (const p of expr.properties) collectNestedCapturesExpr(p.value, result);
      break;
    case "ArrayLiteral":
      for (const e of expr.elements) if (e) collectNestedCapturesExpr(e, result);
      break;
    case "Conditional":
      collectNestedCapturesExpr(expr.consequent, result);
      collectNestedCapturesExpr(expr.alternate, result);
      break;
    case "Logical":
      collectNestedCapturesExpr(expr.left, result);
      collectNestedCapturesExpr(expr.right, result);
      break;
  }
}
