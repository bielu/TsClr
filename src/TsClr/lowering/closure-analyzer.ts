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

import type { IRStatement, IRExpression, IRClassDecl, IRFunctionDecl, IRModule, IRObjectProperty, IRParam } from "../ir/nodes";
import { callParts, fieldValues } from "../ir/nodes";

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
  markShadowedCalls(mod.body, new Set());

  // Build scope tree and analyze
  const moduleScope = new Set<string>();

  // Collect module-level declarations
  for (const stmt of mod.body) {
    collectDeclarations(stmt, moduleScope);
  }

  // What a module-level class extends is read from a static field, so it is not a variable to capture
  for (const name of [...moduleScope]) if (name.startsWith("$super_")) moduleScope.delete(name);

  // Module-level function and class declarations are always accessible via static fields.
  // They should NOT be treated as closure captures — add them to global names.
  const moduleLevelDecls = new Set<string>();
  function collectModuleLevelDecls(stmts: IRStatement[]) {
    for (const stmt of stmts) {
      if (!stmt) continue;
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
  }
  // Also walk top-level expressions for inline functions. This walks the whole body, so it is done once:
  // inside the loop it ran once per top-level statement, which is quadratic in the size of a module.
  walkStatementsForFunctions(mod.body, moduleScope, moduleLevelDecls);
}

/**
 * The name under which the members of the class being analysed capture what it extends: `super` in them reads the
 * variable `$super_<class>` of the function that defines the class (see the local class emitter).
 */
let superCaptureName: string | null = null;

/**
 * Flags calls whose name is a parameter or local of an enclosing function, so that
 * they are not taken for calls of a module function with the same name.
 */
function markShadowedCalls(node: any, shadowed: Set<string>): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node.params) && Array.isArray(node.body)) {
    shadowed = new Set([...shadowed, ...node.params.map((p: IRParam) => p.name)]);
    for (const stmt of node.body) collectDeclarations(stmt, shadowed);
  }
  if (node.kind === "Call" && node.callee.kind === "Identifier" && shadowed.has(node.callee.name)) {
    node.calleeIsShadowed = true;
  }
  for (const child of fieldValues(node)) markShadowedCalls(child, shadowed);
}

function analyzeFunctionClosures(fn: IRFunctionDecl, outerScope: Set<string>, moduleLevelDecls: Set<string> = new Set(), parentParams: Set<string> = new Set()): void {
  const localScope = new Set<string>();

  // The function's own name is local to itself (for recursion)
  localScope.add(fn.name);

  // 'this', 'arguments', and '$newTarget' are implicitly local to every non-arrow function
  if (!fn.isArrow) {
    localScope.add("this");
    localScope.add("arguments");
    localScope.add("$newTarget");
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
  // A default value is evaluated inside the function, so it reads outer variables too
  for (const p of fn.params) {
    if (p.defaultValue) collectExprRefs(p.defaultValue, referenced);
  }

  // Captures = referenced AND declared in outer scope AND not locally declared AND not global
  const captures: string[] = [];
  for (const name of referenced) {
    if (localScope.has(name) || isGlobalName(name)) continue;
    if (!outerScope.has(name)) continue;
    if (moduleLevelDecls.has(name) && !parentParams.has(name)) continue;
    captures.push(name);
  }

  fn.closureCaptures = captures;

  // Recursively analyze nested functions — pass our params AND local vars as parentLocals
  // so nested functions know which module-level names are shadowed by parent function locals
  const combinedScope = new Set([...outerScope, ...localScope]);
  // Every enclosing function's locals shadow the module, not only the nearest one's
  const myLocals = new Set([...parentParams, ...fn.params.map(p => p.name), ...localScope]);
  // A module-level function is read from its static field, inside itself too: its name is no local that nested functions could capture
  if (moduleLevelDecls.has(fn.name) && !parentParams.has(fn.name)) {
    const declared = new Set(fn.params.map(p => p.name));
    for (const stmt of fn.body) collectDeclarations(stmt, declared);
    if (!declared.has(fn.name)) myLocals.delete(fn.name);
  }
  walkStatementsForFunctions(fn.body, combinedScope, moduleLevelDecls, myLocals);
  for (const p of fn.params) {
    if (p.defaultValue) walkExpressionForFunctions(p.defaultValue, combinedScope, moduleLevelDecls, myLocals);
  }

  captureSiblingFunctions(fn.body);

  // Propagate: if any nested function captures a variable from an ancestor scope
  // (not our local scope), we must also capture it to relay it
  const nestedCaptures = collectNestedCaptures(fn.body);
  for (const name of nestedCaptures) {
    if (localScope.has(name) || fn.closureCaptures.includes(name) || isGlobalName(name)) continue;
    if (!outerScope.has(name)) continue;
    if (moduleLevelDecls.has(name) && !parentParams.has(name)) continue;
    fn.closureCaptures.push(name);
  }
}

/**
 * Field initializers run inside the constructor but do not see its parameters and locals. One of those that has the name of
 * a variable an initializer reads gets another name: `class { x = c; constructor() { const c = 1; } }`.
 */
function separateFieldScope(cls: IRClassDecl): void {
  const ctor = cls.constructor;
  if (!ctor || !cls.properties?.some(p => p.init)) return;
  const read = new Set<string>();
  for (const p of cls.properties) if (p.init) collectExprRefs(p.init, read);
  const own = new Set(ctor.params.map(p => p.name));
  for (const s of ctor.body) collectDeclarations(s, own);
  const renames = new Map([...own].filter(name => read.has(name)).map(name => [name, `${name}$ctor`]));
  if (renames.size === 0) return;
  for (const p of ctor.params) {
    p.name = renames.get(p.name) ?? p.name;
    renameLocals(p.defaultValue, renames);
  }
  for (const s of ctor.body) renameLocals(s, renames);
}

/** Renames variables of a function where they are declared and used, except in nested functions that declare the name themselves */
function renameLocals(node: any, renames: Map<string, string>): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node.params) && Array.isArray(node.body)) {
    const own = new Set<string>(node.params.map((p: IRParam) => p.name));
    for (const s of node.body) collectDeclarations(s, own);
    renames = new Map([...renames].filter(([name]) => !own.has(name)));
  }
  if (node.kind === "Identifier" || node.kind === "VarDecl" || node.kind === "FunctionDecl" || node.kind === "ClassDecl") {
    node.name = renames.get(node.name) ?? node.name;
  }
  if (node.kind === "ForOf") node.variable = renames.get(node.variable) ?? node.variable;
  if (node.kind === "TryCatchFinally" && node.catchParam) node.catchParam = renames.get(node.catchParam) ?? node.catchParam;
  for (const child of fieldValues(node)) renameLocals(child, renames);
}

/** Add sibling and self FunctionDecl references to each declaration's closureCaptures */
function captureSiblingFunctions(body: IRStatement[]): void {
  const siblingFuncNames = new Set<string>();
  for (const stmt of body) {
    if (stmt.kind === "FunctionDecl") siblingFuncNames.add(stmt.name);
  }

  for (const stmt of body) {
    if (stmt.kind !== "FunctionDecl") continue;
    const fnRefs = new Set<string>();
    for (const s of stmt.body) collectReferences(s, fnRefs);
    // A parameter or local of the same name shadows the sibling function.
    const ownNames = new Set(stmt.params.map(p => p.name));
    for (const s of stmt.body) collectDeclarations(s, ownNames);
    for (const name of fnRefs) {
      if (siblingFuncNames.has(name) && !ownNames.has(name) && !stmt.closureCaptures.includes(name)) {
        stmt.closureCaptures.push(name);
      }
    }
  }
}

/** The names a function declares itself (parameters and body declarations) added to those of its enclosing functions. */
function withOwnLocals(parentLocals: Set<string>, params: { name: string }[], body: IRStatement[]): Set<string> {
  const own = new Set(parentLocals);
  for (const p of params) own.add(p.name);
  for (const s of body) collectDeclarations(s, own);
  return own;
}

function walkStatementsForFunctions(stmts: IRStatement[], outerScope: Set<string>, mld: Set<string> = new Set(), pp: Set<string> = new Set()): void {
  for (const stmt of stmts) walkStatementForFunctions(stmt, outerScope, mld, pp);
}

function walkStatementForFunctions(stmt: IRStatement, outerScope: Set<string>, mld: Set<string> = new Set(), pp: Set<string> = new Set()): void {
  if (!stmt) return;
  switch (stmt.kind) {
    case "Block": walkStatementsForFunctions(stmt.body, outerScope, mld, pp); break;
    case "If":
      walkExpressionForFunctions(stmt.condition, outerScope, mld, pp);
      walkStatementForFunctions(stmt.then, outerScope, mld, pp);
      if (stmt.else_) walkStatementForFunctions(stmt.else_, outerScope, mld, pp); break;
    case "While": case "DoWhile":
      walkExpressionForFunctions(stmt.condition, outerScope, mld, pp);
      walkStatementForFunctions(stmt.body, outerScope, mld, pp); break;
    case "For":
      if (stmt.init) walkStatementForFunctions(stmt.init, outerScope, mld, pp);
      if (stmt.condition) walkExpressionForFunctions(stmt.condition, outerScope, mld, pp);
      if (stmt.update) walkExpressionForFunctions(stmt.update, outerScope, mld, pp);
      walkStatementForFunctions(stmt.body, outerScope, mld, pp); break;
    case "ForOf":
      walkExpressionForFunctions(stmt.iterable, outerScope, mld, pp);
      walkStatementForFunctions(stmt.body, outerScope, mld, pp); break;
    case "ExpressionStmt": walkExpressionForFunctions(stmt.expression, outerScope, mld, pp); break;
    case "VarDecl": if (stmt.init) walkExpressionForFunctions(stmt.init, outerScope, mld, pp); break;
    case "Return": if (stmt.value) walkExpressionForFunctions(stmt.value, outerScope, mld, pp); break;
    case "Throw": walkExpressionForFunctions(stmt.value, outerScope, mld, pp); break;
    case "TryCatchFinally":
      walkStatementsForFunctions(stmt.tryBlock, outerScope, mld, pp);
      if (stmt.catchBlock) walkStatementsForFunctions(stmt.catchBlock, outerScope, mld, pp);
      if (stmt.finallyBlock) walkStatementsForFunctions(stmt.finallyBlock, outerScope, mld, pp); break;
    case "FunctionDecl": analyzeFunctionClosures(stmt, outerScope, mld, pp); break;
    case "ClassDecl":
      // Analyze constructor body, method bodies, and property initializers for closures
      {
        separateFieldScope(stmt);
        const outerSuperCapture = superCaptureName;
        superCaptureName = stmt.superClass ? `$super_${stmt.name}` : null;
        const classScope = new Set([...outerScope, stmt.name, "this"]);
        if (stmt.constructor) {
          const ctorScope = new Set([...classScope, "arguments", "$newTarget", ...stmt.constructor.params.map(p => p.name)]);
          for (const s of stmt.constructor.body) collectDeclarations(s, ctorScope);
          // The constructor's own parameters and locals shadow module names for the closures inside it
          walkStatementsForFunctions(stmt.constructor.body, ctorScope, mld, withOwnLocals(pp, stmt.constructor.params, stmt.constructor.body));
          captureSiblingFunctions(stmt.constructor.body);

          // Detect constructor references to outer-scope variables (e.g., class self-name).
          // The constructor is emitted as a separate lambda, so it needs closure captures.
          const ctorRefs = new Set<string>();
          for (const s of stmt.constructor.body) collectReferences(s, ctorRefs);
          const ctorLocalNames = new Set<string>(stmt.constructor.params.map((p: any) => p.name));
          // A constructor has its own arguments and new.target; taken from outside they would be those of the function around a class expression
          for (const own of ["this", "arguments", "$newTarget"]) ctorLocalNames.add(own);
          for (const s of stmt.constructor.body) collectDeclarations(s, ctorLocalNames);

          for (const ref of ctorRefs) {
            if (ctorLocalNames.has(ref) || isGlobalName(ref)) continue;
            if (mld.has(ref) && !pp.has(ref)) continue;
            if (outerScope.has(ref)) {
              if (!stmt.constructor.closureCaptures.includes(ref)) {
                stmt.constructor.closureCaptures.push(ref);
              }
            }
          }
        }
        for (const method of stmt.methods) {
          const methodScope = new Set([...classScope, ...method.params.map(p => p.name)]);
          for (const s of method.body) collectDeclarations(s, methodScope);
          walkStatementsForFunctions(method.body, methodScope, mld, withOwnLocals(pp, method.params, method.body));
          captureSiblingFunctions(method.body);

          // Detect method references to outer-scope variables.
          // Methods are emitted as separate functions. They can access module vars via
          // static fields, but variables from enclosing FUNCTION scopes need closure capture.
          // Only capture variables that are:
          // - Referenced in the method body
          // - NOT in the method's own params or local declarations
          // - NOT the class name or "this"
          // - NOT a global
          // - NOT a module-level declaration
          // - In the outer scope (accessible to the class)
          const methodRefs = new Set<string>();
          for (const s of method.body) collectReferences(s, methodRefs);
          // Build the set of names LOCAL to the method (params + body declarations)
          const methodLocalNames = new Set<string>(method.params.map((p: any) => p.name));
          methodLocalNames.add("this");
          for (const s of method.body) collectDeclarations(s, methodLocalNames);

          for (const ref of methodRefs) {
            if (methodLocalNames.has(ref) || isGlobalName(ref)) continue;
            if (mld.has(ref) && !pp.has(ref)) continue;
            // This variable is from an outer scope — needs capture
            if (outerScope.has(ref)) {
              if (!(method as any)._outerCaptures) (method as any)._outerCaptures = [];
              if (!(method as any)._outerCaptures.includes(ref)) {
                (method as any)._outerCaptures.push(ref);
              }
            }
          }
        }
        // Also analyze static methods — same as instance methods
        for (const method of stmt.staticMethods ?? []) {
          const methodScope = new Set([...classScope, ...method.params.map((p: any) => p.name)]);
          for (const s of method.body) collectDeclarations(s, methodScope);
          walkStatementsForFunctions(method.body, methodScope, mld, withOwnLocals(pp, method.params, method.body));
          captureSiblingFunctions(method.body);

          const methodRefs = new Set<string>();
          for (const s of method.body) collectReferences(s, methodRefs);
          const methodLocalNames = new Set<string>(method.params.map((p: any) => p.name));
          methodLocalNames.add("this");
          for (const s of method.body) collectDeclarations(s, methodLocalNames);

          for (const ref of methodRefs) {
            if (methodLocalNames.has(ref) || isGlobalName(ref)) continue;
            if (mld.has(ref) && !pp.has(ref)) continue;
            if (outerScope.has(ref)) {
              if (!(method as any)._outerCaptures) (method as any)._outerCaptures = [];
              if (!(method as any)._outerCaptures.includes(ref)) {
                (method as any)._outerCaptures.push(ref);
              }
            }
          }
        }
        // Property initializers (class fields) can contain arrow functions that capture 'this'
        for (const prop of stmt.properties ?? []) {
          if (prop.init) walkExpressionForFunctions(prop.init, classScope, mld, pp);
        }
        for (const prop of stmt.staticProperties ?? []) {
          if (prop.init) walkExpressionForFunctions(prop.init, classScope, mld, pp);
        }
        const outerNames = (expressions: (IRExpression | null | undefined)[]): string[] => {
          const refs = new Set<string>();
          for (const e of expressions) if (e) collectExprRefs(e, refs);
          return [...refs].filter(name => name !== "this" && name !== stmt.name && !isGlobalName(name)
            && outerScope.has(name) && (!mld.has(name) || pp.has(name)));
        };
        stmt.fieldCaptures = outerNames((stmt.properties ?? []).map(p => p.init));
        stmt.definitionCaptures = outerNames([stmt.superClass, ...(stmt.staticProperties ?? []).map(p => p.init)]);
        superCaptureName = outerSuperCapture;
      }
      break;
  }
}

function walkExpressionForFunctions(expr: IRExpression, outerScope: Set<string>, mld: Set<string> = new Set(), pp: Set<string> = new Set()): void {
  switch (expr.kind) {
    case "Function":
      // Treat like a FunctionDecl for analysis.
      // Use the explicit name only if it doesn't shadow an outer variable
      // (inferred names like `var app = function() {}` would shadow `app`)
      const fnExprName = (expr.name && !outerScope.has(expr.name)) ? expr.name : "<anon>";
      const fnDecl: IRFunctionDecl = {
        kind: "FunctionDecl",
        name: fnExprName,
        params: expr.params,
        body: expr.body,
        isArrow: expr.isArrow,
        isGenerator: expr.isGenerator,
        isAsync: expr.isAsync,
        closureCaptures: [],
        strategy: expr.strategy,
      };
      analyzeFunctionClosures(fnDecl, outerScope, mld, pp);
      expr.closureCaptures = fnDecl.closureCaptures;
      break;
    case "Call":
      for (const e of callParts(expr)) walkExpressionForFunctions(e, outerScope, mld, pp);
      break;
    case "BinaryOp":
      walkExpressionForFunctions(expr.left, outerScope, mld, pp);
      walkExpressionForFunctions(expr.right, outerScope, mld, pp);
      break;
    case "UnaryOp":
    case "UpdateOp":
    case "TypeOf":
      walkExpressionForFunctions(expr.operand, outerScope, mld, pp);
      break;
    case "Spread":
      walkExpressionForFunctions(expr.argument, outerScope, mld, pp);
      break;
    case "InstanceOf":
      walkExpressionForFunctions(expr.left, outerScope, mld, pp);
      walkExpressionForFunctions(expr.right, outerScope, mld, pp);
      break;
    case "Assignment":
      walkExpressionForFunctions(expr.target, outerScope, mld, pp);
      walkExpressionForFunctions(expr.value, outerScope, mld, pp);
      break;
    case "PropertyAccess":
      walkExpressionForFunctions(expr.object, outerScope, mld, pp);
      break;
    case "ElementAccess":
      walkExpressionForFunctions(expr.object, outerScope, mld, pp);
      walkExpressionForFunctions(expr.index, outerScope, mld, pp);
      break;
    case "ObjectLiteral":
      for (const p of expr.properties) for (const e of propertyExpressions(p)) walkExpressionForFunctions(e, outerScope, mld, pp);
      break;
    case "ArrayLiteral":
      for (const e of expr.elements) if (e) walkExpressionForFunctions(e, outerScope, mld, pp);
      break;
    case "Conditional":
      walkExpressionForFunctions(expr.condition, outerScope, mld, pp);
      walkExpressionForFunctions(expr.consequent, outerScope, mld, pp);
      walkExpressionForFunctions(expr.alternate, outerScope, mld, pp);
      break;
    case "Logical":
      walkExpressionForFunctions(expr.left, outerScope, mld, pp);
      walkExpressionForFunctions(expr.right, outerScope, mld, pp);
      break;
    case "TemplateLiteral":
      for (const e of expr.expressions) walkExpressionForFunctions(e, outerScope, mld, pp);
      break;
    case "New":
      walkExpressionForFunctions(expr.callee, outerScope, mld, pp);
      for (const a of expr.args) walkExpressionForFunctions(a, outerScope, mld, pp);
      break;
  }
}

/** What an object literal's property evaluates: a computed key, then the value */
export function propertyExpressions(p: IRObjectProperty): IRExpression[] {
  return [typeof p.key === "string" ? null : p.key, p.computedKey, p.value].filter((e): e is IRExpression => !!e);
}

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

function collectReferences(stmt: IRStatement, refs: Set<string>): void {
  if (!stmt) return;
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
      if (expr.name === "super" && superCaptureName) refs.add(superCaptureName);
      break;
    case "BinaryOp":
      collectExprRefs(expr.left, refs);
      collectExprRefs(expr.right, refs);
      break;
    case "UnaryOp":
      collectExprRefs(expr.operand, refs);
      break;
    case "Call":
      for (const e of callParts(expr)) collectExprRefs(e, refs);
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
      for (const p of expr.properties) for (const e of propertyExpressions(p)) collectExprRefs(e, refs);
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
  "Error", "AggregateError", "TypeError", "RangeError", "ReferenceError",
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
  if (!stmt) return;
  if (stmt.kind === "FunctionDecl") {
    for (const cap of stmt.closureCaptures) result.push(cap);
  } else if (stmt.kind === "ClassDecl") {
    // And the constructor's, which a class expression's wrapper function has to capture for it
    for (const cap of (stmt as any).constructor?.closureCaptures ?? []) result.push(cap);
    for (const cap of [...stmt.fieldCaptures ?? [], ...stmt.definitionCaptures ?? []]) result.push(cap);
    // Propagate method outer captures (variables methods reference from beyond class scope)
    for (const method of [...(stmt as any).methods ?? [], ...(stmt as any).staticMethods ?? []]) {
      for (const cap of (method as any)._outerCaptures ?? []) result.push(cap);
    }
    // A computed member name is evaluated where the class is defined, so the variables in it come from outside the class too
    const keyRefs = new Set<string>();
    for (const member of [...(stmt as any).methods ?? [], ...(stmt as any).staticMethods ?? [], ...(stmt as any).properties ?? [], ...(stmt as any).staticProperties ?? []]) {
      if (member.isComputed && member.computedKey) collectExprRefs(member.computedKey, keyRefs);
    }
    for (const name of keyRefs) result.push(name);
  } else {
    forEachChild(stmt, s => collectNestedCapturesStmt(s, result), e => collectNestedCapturesExpr(e, result));
  }
}

function collectNestedCapturesExpr(expr: IRExpression, result: string[]): void {
  if (expr.kind === "Function") {
    for (const cap of expr.closureCaptures) result.push(cap);
    return;
  }
  forEachChild(expr, s => collectNestedCapturesStmt(s, result), e => collectNestedCapturesExpr(e, result));
}

/** Visits the statements and expressions directly inside a node, whatever its kind */
function forEachChild(node: object, statement: (s: IRStatement) => void, expression: (e: IRExpression) => void): void {
  for (const value of fieldValues(node)) {
    for (const child of Array.isArray(value) ? value : [value]) {
      if (!child || typeof child !== "object") continue;
      if (typeof child.kind !== "string") forEachChild(child, statement, expression); // an object literal's property
      else if (STATEMENT_KINDS.has(child.kind)) statement(child);
      else expression(child);
    }
  }
}

const STATEMENT_KINDS = new Set([
  "VarDecl", "FunctionDecl", "ClassDecl", "ExpressionStmt", "Return", "If", "While", "DoWhile",
  "For", "ForOf", "Block", "Throw", "TryCatchFinally", "Break", "Continue",
]);
