/**
 * Super call rewriting for class inheritance.
 * Transforms super(args) and super.method(args) in IR to use
 * the stored superclass variable reference.
 */

import type { IRExpression, IRParam, IRStatement } from "../ir/nodes";
import { DYNAMIC, mapCall } from "../ir/nodes";

/**
 * Rewrites whatever a node of an unlisted kind contains, so that no kind hides a
 * `super`. Nested functions and classes have their own and are left alone.
 */
function mapChildren<T>(node: T, statement: (s: IRStatement) => IRStatement, expression: (e: IRExpression) => IRExpression): T {
  const kind = (node as any).kind;
  if (kind === "Function" || kind === "FunctionDecl" || kind === "ClassDecl") return node;
  if (kind === "Call") return mapCall(node as any, expression) as T;
  const map = (value: any): any => {
    if (Array.isArray(value)) return value.map(map);
    if (!value || typeof value !== "object") return value;
    if (typeof value.kind !== "string") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, map(v)]));
    return STATEMENT_KINDS.has(value.kind) ? statement(value) : expression(value);
  };
  return Object.fromEntries(Object.entries(node as any).map(([k, v]) => [k, k === "strategy" ? v : map(v)])) as T;
}

const STATEMENT_KINDS = new Set([
  "VarDecl", "FunctionDecl", "ClassDecl", "ExpressionStmt", "Return", "If", "While", "DoWhile",
  "For", "ForOf", "Block", "Throw", "TryCatchFinally", "Break", "Continue",
]);

const reflectMember = (name: string): IRExpression => ({
  kind: "PropertyAccess", property: name, strategy: DYNAMIC,
  object: { kind: "Identifier", name: "Reflect", binding: "global", strategy: DYNAMIC },
});
export const thisRef = (): IRExpression => ({ kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC });
const stringKey = (name: string): IRExpression => ({ kind: "Literal", value: name, strategy: DYNAMIC });

/** A read of a property of the parent: a getter there runs with this as the receiver, not with the parent's prototype */
function superGet(home: IRExpression, key: IRExpression): IRExpression {
  return { kind: "Call", strategy: DYNAMIC, callee: reflectMember("get"), thisArg: null, args: [home, key, thisRef()] };
}

/** A write to a property of the parent: a setter there runs with this as the receiver */
function superSet(home: IRExpression, key: IRExpression, value: IRExpression): IRExpression {
  return { kind: "Call", strategy: DYNAMIC, callee: reflectMember("set"), thisArg: null, args: [home, key, value, thisRef()] };
}

/** The same rewrite for the default values of parameters */
export function inDefaults(params: IRParam[], rewrite: (stmts: IRStatement[]) => IRStatement[]): IRParam[] {
  return params.map(p => {
    if (!p.defaultValue) return p;
    const [statement] = rewrite([{ kind: "ExpressionStmt", expression: p.defaultValue }]);
    return { ...p, defaultValue: (statement as Extract<IRStatement, { kind: "ExpressionStmt" }>).expression };
  });
}

/** Rewrite super(args) calls to $superVar.call(this, ...args) and
 *  super.method(args) to $superVar.prototype.method.call(this, ...args) */
export function rewriteSuperCalls(stmts: IRStatement[], superVarName: string): IRStatement[] {
  return stmts.map(s => rewriteSuperInStmt(s, superVarName));
}

/** A `return` without a value in a derived constructor returns `this`: super() may have replaced the object that `new` made (see BindSuper in the runtime) */
export function returningThis(body: IRStatement[]): IRStatement[] {
  const withThis = (stmt: IRStatement): IRStatement =>
    !stmt ? stmt : stmt.kind === "Return" && !stmt.value ? { ...stmt, value: thisRef() } : mapChildren(stmt, withThis, e => e);
  return body.map(withThis);
}

/** The value of a static field, where `this` is the class and `super` what it extends */
export function rewriteStaticInitializer(init: IRExpression, className: string): IRExpression {
  const [statement] = rewriteSuperStaticAccess([{ kind: "ExpressionStmt", expression: init }], className);
  return replaceIdentifier((statement as Extract<IRStatement, { kind: "ExpressionStmt" }>).expression, "this", className);
}

/** Renames an identifier everywhere but in nested functions and classes, which have a `this` of their own */
export function replaceIdentifier<T>(node: T, from: string, to: string): T {
  const replaced = (value: any): any => {
    if (Array.isArray(value)) return value.map(replaced);
    if (!value || typeof value !== "object") return value;
    if (value.kind === "Identifier") return value.name === from ? { ...value, name: to } : value;
    if (value.kind === "ClassDecl" || ((value.kind === "Function" || value.kind === "FunctionDecl") && !value.isArrow)) return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, key === "strategy" ? child : replaced(child)]));
  };
  return replaced(node);
}

/** Rewrite super.x in static methods to ParentClass.x.
 *  In static methods the home object is the class constructor itself,
 *  so super resolves to the parent constructor. */
export function rewriteSuperStaticAccess(stmts: IRStatement[], className: string): IRStatement[] {
  return stmts.map(s => rewriteSuperStaticInStmt(s, className));
}

/** Like rewriteSuperCalls but only rewrites super.x / super.x() property access,
 *  leaving super() constructor calls untouched (for use in constructor bodies
 *  where the expression-writer handles super() specially). */
export function rewriteSuperPropertyAccess(stmts: IRStatement[], superVarName: string): IRStatement[] {
  return stmts.map(s => rewriteSuperPropInStmt(s, superVarName));
}

function rewriteSuperPropInStmt(stmt: IRStatement, sv: string): IRStatement {
  switch (stmt.kind) {
    case "ExpressionStmt":
      return { ...stmt, expression: rewriteSuperPropInExpr(stmt.expression, sv) };
    case "VarDecl":
      return stmt.init ? { ...stmt, init: rewriteSuperPropInExpr(stmt.init, sv) } : stmt;
    case "Return":
      return stmt.value ? { ...stmt, value: rewriteSuperPropInExpr(stmt.value, sv) } : stmt;
    case "If":
      return {
        ...stmt,
        condition: rewriteSuperPropInExpr(stmt.condition, sv),
        then: rewriteSuperPropInStmt(stmt.then, sv),
        else_: stmt.else_ ? rewriteSuperPropInStmt(stmt.else_, sv) : stmt.else_,
      };
    case "Block":
      return { ...stmt, body: rewriteSuperPropertyAccess(stmt.body, sv) };
    case "While": case "DoWhile":
      return { ...stmt, condition: rewriteSuperPropInExpr(stmt.condition, sv), body: rewriteSuperPropInStmt(stmt.body, sv) };
    case "For":
      return {
        ...stmt,
        init: stmt.init ? rewriteSuperPropInStmt(stmt.init, sv) : stmt.init,
        condition: stmt.condition ? rewriteSuperPropInExpr(stmt.condition, sv) : stmt.condition,
        update: stmt.update ? rewriteSuperPropInExpr(stmt.update, sv) : stmt.update,
        body: rewriteSuperPropInStmt(stmt.body, sv),
      };
    case "Throw":
      return { ...stmt, value: rewriteSuperPropInExpr(stmt.value, sv) };
    default:
      return mapChildren(stmt, s => rewriteSuperPropInStmt(s, sv), e => rewriteSuperPropInExpr(e, sv));
  }
}

function rewriteSuperPropInExpr(expr: IRExpression, sv: string): IRExpression {
  // super.method(args) → $super.prototype.method.call(this, ...args)
  if (expr.kind === "Call" && expr.callee.kind === "PropertyAccess"
      && expr.callee.object.kind === "Identifier" && expr.callee.object.name === "super") {
    return {
      kind: "Call", strategy: DYNAMIC,
      callee: {
        kind: "PropertyAccess", property: "call", strategy: DYNAMIC,
        object: {
          kind: "PropertyAccess", property: expr.callee.property, strategy: DYNAMIC,
          object: {
            kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
            object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
          },
        },
      },
      thisArg: null,
      args: [
        { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC },
        ...expr.args.map(a => rewriteSuperPropInExpr(a, sv)),
      ],
    };
  }

  // super.prop (non-call) → $super.prototype.prop
  if (expr.kind === "PropertyAccess" && expr.object.kind === "Identifier" && expr.object.name === "super") {
    return superGet({
      kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
      object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
    }, stringKey(expr.property));
  }

  // super[expr] (non-call) → $super.prototype[expr]
  if (expr.kind === "ElementAccess" && expr.object.kind === "Identifier" && expr.object.name === "super") {
    return superGet({
      kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
      object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
    }, rewriteSuperPropInExpr(expr.index, sv));
  }

  // super.prop = value → Reflect.set($super.prototype, "prop", value, this)
  if (expr.kind === "Assignment" && expr.op === "=" && expr.target.kind === "PropertyAccess"
      && expr.target.object.kind === "Identifier" && expr.target.object.name === "super") {
    return superSet({
      kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
      object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
    }, stringKey(expr.target.property), rewriteSuperPropInExpr(expr.value, sv));
  }

  // Do NOT rewrite super() — leave it for the expression-writer

  // Recurse into subexpressions
  switch (expr.kind) {
    case "Call":
      return mapCall(expr, e => rewriteSuperPropInExpr(e, sv));
    case "BinaryOp":
      return { ...expr, left: rewriteSuperPropInExpr(expr.left, sv), right: rewriteSuperPropInExpr(expr.right, sv) };
    case "UnaryOp":
      // delete super.x → throw ReferenceError (ES §12.5.3.2)
      if (expr.op === "delete" && expr.operand.kind === "PropertyAccess"
          && expr.operand.object.kind === "Identifier" && expr.operand.object.name === "super") {
        return {
          kind: "Call", strategy: DYNAMIC, thisArg: null,
          callee: { kind: "Identifier", name: "$runtime_throwReferenceError", binding: "global", strategy: DYNAMIC },
          args: [{ kind: "Literal", value: "Cannot delete super property", strategy: DYNAMIC }],
        } as any;
      }
      // delete super[expr] → throw ReferenceError (ES §12.5.3.2)
      if (expr.op === "delete" && expr.operand.kind === "ElementAccess"
          && expr.operand.object.kind === "Identifier" && expr.operand.object.name === "super") {
        return {
          kind: "Call", strategy: DYNAMIC, thisArg: null,
          callee: { kind: "Identifier", name: "$runtime_throwReferenceError", binding: "global", strategy: DYNAMIC },
          args: [{ kind: "Literal", value: "Cannot delete super property", strategy: DYNAMIC }],
        } as any;
      }
      return { ...expr, operand: rewriteSuperPropInExpr(expr.operand, sv) };
    case "Assignment":
      return { ...expr, target: rewriteSuperPropInExpr(expr.target, sv), value: rewriteSuperPropInExpr(expr.value, sv) };
    case "PropertyAccess":
      return { ...expr, object: rewriteSuperPropInExpr(expr.object, sv) };
    case "ElementAccess":
      return { ...expr, object: rewriteSuperPropInExpr(expr.object, sv), index: rewriteSuperPropInExpr(expr.index, sv) };
    case "Conditional":
      return { ...expr, condition: rewriteSuperPropInExpr(expr.condition, sv), consequent: rewriteSuperPropInExpr(expr.consequent, sv), alternate: rewriteSuperPropInExpr(expr.alternate, sv) };
    case "ObjectLiteral":
      return { ...expr, properties: expr.properties.map((p: any) => ({ ...p, value: rewriteSuperPropInExpr(p.value, sv) })) };
    case "ArrayLiteral":
      return { ...expr, elements: expr.elements.map((e: any) => e ? rewriteSuperPropInExpr(e, sv) : e) };
    case "New":
      return { ...expr, callee: rewriteSuperPropInExpr(expr.callee, sv), args: expr.args.map((a: any) => rewriteSuperPropInExpr(a, sv)) };
    case "Function":
      // Arrow functions lexically inherit super from enclosing scope.
      // Inside constructors, super() calls must also be rewritten because the
      // arrow lambda won't have $obj or currentSuperClassName at emit time.
      if (expr.isArrow) {
        const rewrittenBody = rewriteSuperCallsForCtorArrow(expr.body, sv);
        // If the arrow body had super() calls, ensure $superCalled is in closureCaptures
        if (arrowBodyHasSuperCall(expr.body)) {
          const captures = expr.closureCaptures ? [...expr.closureCaptures] : [];
          if (!captures.includes("$superCalled")) captures.push("$superCalled");
          return { ...expr, body: rewrittenBody, closureCaptures: captures };
        }
        return { ...expr, body: rewrittenBody };
      }
      return expr;
    default:
      return mapChildren(expr, s => rewriteSuperPropInStmt(s, sv), e => rewriteSuperPropInExpr(e, sv));
  }
}

// --- Static super rewriting ---
// In static methods, super.x → ParentClass.x

function rewriteSuperStaticInStmt(stmt: IRStatement, cn: string): IRStatement {
  switch (stmt.kind) {
    case "ExpressionStmt":
      return { ...stmt, expression: rewriteSuperStaticInExpr(stmt.expression, cn) };
    case "VarDecl":
      return stmt.init ? { ...stmt, init: rewriteSuperStaticInExpr(stmt.init, cn) } : stmt;
    case "Return":
      return stmt.value ? { ...stmt, value: rewriteSuperStaticInExpr(stmt.value, cn) } : stmt;
    case "If":
      return {
        ...stmt,
        condition: rewriteSuperStaticInExpr(stmt.condition, cn),
        then: rewriteSuperStaticInStmt(stmt.then, cn),
        else_: stmt.else_ ? rewriteSuperStaticInStmt(stmt.else_, cn) : stmt.else_,
      };
    case "Block":
      return { ...stmt, body: rewriteSuperStaticAccess(stmt.body, cn) };
    case "While": case "DoWhile":
      return { ...stmt, condition: rewriteSuperStaticInExpr(stmt.condition, cn), body: rewriteSuperStaticInStmt(stmt.body, cn) };
    case "For":
      return {
        ...stmt,
        init: stmt.init ? rewriteSuperStaticInStmt(stmt.init, cn) : stmt.init,
        condition: stmt.condition ? rewriteSuperStaticInExpr(stmt.condition, cn) : stmt.condition,
        update: stmt.update ? rewriteSuperStaticInExpr(stmt.update, cn) : stmt.update,
        body: rewriteSuperStaticInStmt(stmt.body, cn),
      };
    case "Throw":
      return { ...stmt, value: rewriteSuperStaticInExpr(stmt.value, cn) };
    default:
      return mapChildren(stmt, s => rewriteSuperStaticInStmt(s, cn), e => rewriteSuperStaticInExpr(e, cn));
  }
}

function rewriteSuperStaticInExpr(expr: IRExpression, cn: string): IRExpression {
  // Helper: Object.getPrototypeOf(ClassName) — resolves super at runtime
  const superBase = (): IRExpression => ({
    kind: "Call", strategy: DYNAMIC, thisArg: null,
    callee: {
      kind: "PropertyAccess", property: "getPrototypeOf", strategy: DYNAMIC,
      object: { kind: "Identifier", name: "Object", binding: "global", strategy: DYNAMIC },
    },
    args: [{ kind: "Identifier", name: cn, binding: "local", strategy: DYNAMIC }],
  });

  // super.method(args) → Object.getPrototypeOf(Class).method.call(this, ...args)
  if (expr.kind === "Call" && expr.callee.kind === "PropertyAccess"
      && expr.callee.object.kind === "Identifier" && expr.callee.object.name === "super") {
    return {
      kind: "Call", strategy: DYNAMIC,
      callee: {
        kind: "PropertyAccess", property: "call", strategy: DYNAMIC,
        object: {
          kind: "PropertyAccess", property: expr.callee.property, strategy: DYNAMIC,
          object: superBase(),
        },
      },
      thisArg: null,
      args: [
        { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC },
        ...expr.args.map(a => rewriteSuperStaticInExpr(a, cn)),
      ],
    };
  }

  // super.prop (non-call) → Object.getPrototypeOf(Class).prop
  if (expr.kind === "PropertyAccess" && expr.object.kind === "Identifier" && expr.object.name === "super") {
    return superGet(superBase(), stringKey(expr.property));
  }

  // super.prop = value → Reflect.set(Object.getPrototypeOf(Class), "prop", value, this)
  if (expr.kind === "Assignment" && expr.op === "=" && expr.target.kind === "PropertyAccess"
      && expr.target.object.kind === "Identifier" && expr.target.object.name === "super") {
    return superSet(superBase(), stringKey(expr.target.property), rewriteSuperStaticInExpr(expr.value, cn));
  }

  // super[expr] (non-call) → Object.getPrototypeOf(Class)[expr]
  if (expr.kind === "ElementAccess" && expr.object.kind === "Identifier" && expr.object.name === "super") {
    return superGet(superBase(), rewriteSuperStaticInExpr(expr.index, cn));
  }

  // Recurse into subexpressions
  switch (expr.kind) {
    case "Call":
      return mapCall(expr, e => rewriteSuperStaticInExpr(e, cn));
    case "BinaryOp":
      return { ...expr, left: rewriteSuperStaticInExpr(expr.left, cn), right: rewriteSuperStaticInExpr(expr.right, cn) };
    case "UnaryOp":
      return { ...expr, operand: rewriteSuperStaticInExpr(expr.operand, cn) };
    case "Assignment":
      return { ...expr, target: rewriteSuperStaticInExpr(expr.target, cn), value: rewriteSuperStaticInExpr(expr.value, cn) };
    case "PropertyAccess":
      return { ...expr, object: rewriteSuperStaticInExpr(expr.object, cn) };
    case "ElementAccess":
      return { ...expr, object: rewriteSuperStaticInExpr(expr.object, cn), index: rewriteSuperStaticInExpr(expr.index, cn) };
    case "Conditional":
      return { ...expr, condition: rewriteSuperStaticInExpr(expr.condition, cn), consequent: rewriteSuperStaticInExpr(expr.consequent, cn), alternate: rewriteSuperStaticInExpr(expr.alternate, cn) };
    case "ObjectLiteral":
      return { ...expr, properties: expr.properties.map((p: any) => ({ ...p, value: rewriteSuperStaticInExpr(p.value, cn) })) };
    case "ArrayLiteral":
      return { ...expr, elements: expr.elements.map((e: any) => e ? rewriteSuperStaticInExpr(e, cn) : e) };
    case "New":
      return { ...expr, callee: rewriteSuperStaticInExpr(expr.callee, cn), args: expr.args.map((a: any) => rewriteSuperStaticInExpr(a, cn)) };
    case "Function":
      if (expr.isArrow) {
        return { ...expr, body: rewriteSuperStaticAccess(expr.body, cn) };
      }
      return expr;
    default:
      return mapChildren(expr, s => rewriteSuperStaticInStmt(s, cn), e => rewriteSuperStaticInExpr(e, cn));
  }
}

/** Check if a constructor body contains super() calls inside arrow functions.
 *  Used to determine whether $superCalled needs to be captured. */
export function bodyHasSuperInArrows(stmts: IRStatement[]): boolean {
  for (const s of stmts) {
    if (hasSuperInArrowsStmt(s)) return true;
  }
  return false;
}

function hasSuperInArrowsStmt(stmt: IRStatement): boolean {
  if (!stmt) return false;
  switch (stmt.kind) {
    case "ExpressionStmt": return hasSuperInArrowsExpr(stmt.expression);
    case "VarDecl": return stmt.init ? hasSuperInArrowsExpr(stmt.init) : false;
    case "Return": return stmt.value ? hasSuperInArrowsExpr(stmt.value) : false;
    case "If": return hasSuperInArrowsExpr(stmt.condition) || hasSuperInArrowsStmt(stmt.then) || (stmt.else_ ? hasSuperInArrowsStmt(stmt.else_) : false);
    case "Block": return stmt.body.some(s => hasSuperInArrowsStmt(s));
    case "While": case "DoWhile": return hasSuperInArrowsExpr(stmt.condition) || hasSuperInArrowsStmt(stmt.body);
    case "For": return (stmt.init ? hasSuperInArrowsStmt(stmt.init) : false) || (stmt.condition ? hasSuperInArrowsExpr(stmt.condition) : false) || (stmt.update ? hasSuperInArrowsExpr(stmt.update) : false) || hasSuperInArrowsStmt(stmt.body);
    case "ForOf": return hasSuperInArrowsStmt(stmt.body);
    case "Throw": return hasSuperInArrowsExpr(stmt.value);
    default: return false;
  }
}

function hasSuperInArrowsExpr(expr: IRExpression): boolean {
  if (!expr) return false;
  // Arrow function containing super() call
  if (expr.kind === "Function" && expr.isArrow) {
    return arrowBodyHasSuperCall(expr.body);
  }
  switch (expr.kind) {
    case "Call": return hasSuperInArrowsExpr(expr.callee) || expr.args.some(a => hasSuperInArrowsExpr(a));
    case "BinaryOp": return hasSuperInArrowsExpr(expr.left) || hasSuperInArrowsExpr(expr.right);
    case "UnaryOp": return hasSuperInArrowsExpr(expr.operand);
    case "Assignment": return hasSuperInArrowsExpr(expr.target) || hasSuperInArrowsExpr(expr.value);
    case "PropertyAccess": return hasSuperInArrowsExpr(expr.object);
    case "ElementAccess": return hasSuperInArrowsExpr(expr.object) || hasSuperInArrowsExpr(expr.index);
    case "Conditional": return hasSuperInArrowsExpr(expr.condition) || hasSuperInArrowsExpr(expr.consequent) || hasSuperInArrowsExpr(expr.alternate);
    case "ObjectLiteral": return expr.properties.some((p: any) => hasSuperInArrowsExpr(p.value));
    case "ArrayLiteral": return expr.elements.some((e: any) => e ? hasSuperInArrowsExpr(e) : false);
    case "New": return hasSuperInArrowsExpr(expr.callee) || expr.args.some((a: any) => hasSuperInArrowsExpr(a));
    default: return false;
  }
}

function arrowBodyHasSuperCall(stmts: IRStatement[]): boolean {
  for (const s of stmts) {
    if (arrowStmtHasSuperCall(s)) return true;
  }
  return false;
}

function arrowStmtHasSuperCall(stmt: IRStatement): boolean {
  if (!stmt) return false;
  switch (stmt.kind) {
    case "ExpressionStmt": return arrowExprHasSuperCall(stmt.expression);
    case "VarDecl": return stmt.init ? arrowExprHasSuperCall(stmt.init) : false;
    case "Return": return stmt.value ? arrowExprHasSuperCall(stmt.value) : false;
    case "If": return arrowExprHasSuperCall(stmt.condition) || arrowStmtHasSuperCall(stmt.then) || (stmt.else_ ? arrowStmtHasSuperCall(stmt.else_) : false);
    case "Block": return stmt.body.some(s => arrowStmtHasSuperCall(s));
    case "While": case "DoWhile": return arrowExprHasSuperCall(stmt.condition) || arrowStmtHasSuperCall(stmt.body);
    case "For": return (stmt.init ? arrowStmtHasSuperCall(stmt.init) : false) || (stmt.condition ? arrowExprHasSuperCall(stmt.condition) : false) || (stmt.update ? arrowExprHasSuperCall(stmt.update) : false) || arrowStmtHasSuperCall(stmt.body);
    case "ForOf": return arrowStmtHasSuperCall(stmt.body);
    case "Throw": return arrowExprHasSuperCall(stmt.value);
    default: return false;
  }
}

function arrowExprHasSuperCall(expr: IRExpression): boolean {
  if (!expr) return false;
  // super(args) call
  if (expr.kind === "Call" && expr.callee.kind === "Identifier" && expr.callee.name === "super") return true;
  // Recurse into nested arrows too
  if (expr.kind === "Function" && expr.isArrow) return arrowBodyHasSuperCall(expr.body);
  switch (expr.kind) {
    case "Call": return arrowExprHasSuperCall(expr.callee) || expr.args.some(a => arrowExprHasSuperCall(a));
    case "BinaryOp": return arrowExprHasSuperCall(expr.left) || arrowExprHasSuperCall(expr.right);
    case "UnaryOp": return arrowExprHasSuperCall(expr.operand);
    case "Assignment": return arrowExprHasSuperCall(expr.target) || arrowExprHasSuperCall(expr.value);
    case "PropertyAccess": return arrowExprHasSuperCall(expr.object);
    case "ElementAccess": return arrowExprHasSuperCall(expr.object) || arrowExprHasSuperCall(expr.index);
    case "Conditional": return arrowExprHasSuperCall(expr.condition) || arrowExprHasSuperCall(expr.consequent) || arrowExprHasSuperCall(expr.alternate);
    case "ObjectLiteral": return expr.properties.some((p: any) => arrowExprHasSuperCall(p.value));
    case "ArrayLiteral": return expr.elements.some((e: any) => e ? arrowExprHasSuperCall(e) : false);
    case "New": return arrowExprHasSuperCall(expr.callee) || expr.args.some((a: any) => arrowExprHasSuperCall(a));
    default: return false;
  }
}

/** Rewrite super() calls inside arrow functions that live in constructor bodies.
 *  Unlike rewriteSuperPropertyAccess (which leaves super() for the expression-writer),
 *  this also rewrites super(args) into a sequence that calls the super constructor,
 *  copies properties to `this`, and evaluates to `this`. */
function rewriteSuperCallsForCtorArrow(stmts: IRStatement[], sv: string): IRStatement[] {
  return stmts.map(s => rewriteSuperCtorArrowStmt(s, sv));
}

function rewriteSuperCtorArrowStmt(stmt: IRStatement, sv: string): IRStatement {
  if (!stmt) return stmt;
  switch (stmt.kind) {
    case "ExpressionStmt":
      // super(args) as statement → { $superResult = $sv(this, args); copyProperties(this, $superResult); }
      if (stmt.expression.kind === "Call" && stmt.expression.callee.kind === "Identifier" && stmt.expression.callee.name === "super") {
        return superCallToBlock(stmt.expression, sv);
      }
      return { ...stmt, expression: rewriteSuperCtorArrowExpr(stmt.expression, sv) };
    case "VarDecl":
      return stmt.init ? { ...stmt, init: rewriteSuperCtorArrowExpr(stmt.init, sv) } : stmt;
    case "Return":
      // return super(args) → { $superResult = ...; copyProperties; return this; }
      if (stmt.value && stmt.value.kind === "Call" && stmt.value.callee.kind === "Identifier" && stmt.value.callee.name === "super") {
        return {
          kind: "Block",
          body: [
            ...superCallToStatements(stmt.value, sv),
            { kind: "Return", value: { kind: "Identifier", name: "this", binding: "local" as const, strategy: DYNAMIC } },
          ],
        };
      }
      return stmt.value ? { ...stmt, value: rewriteSuperCtorArrowExpr(stmt.value, sv) } : stmt;
    case "If":
      return {
        ...stmt,
        condition: rewriteSuperCtorArrowExpr(stmt.condition, sv),
        then: rewriteSuperCtorArrowStmt(stmt.then, sv),
        else_: stmt.else_ ? rewriteSuperCtorArrowStmt(stmt.else_, sv) : stmt.else_,
      };
    case "Block":
      return { ...stmt, body: rewriteSuperCallsForCtorArrow(stmt.body, sv) };
    case "While": case "DoWhile":
      return { ...stmt, condition: rewriteSuperCtorArrowExpr(stmt.condition, sv), body: rewriteSuperCtorArrowStmt(stmt.body, sv) };
    case "For":
      return {
        ...stmt,
        init: stmt.init ? rewriteSuperCtorArrowStmt(stmt.init, sv) : stmt.init,
        condition: stmt.condition ? rewriteSuperCtorArrowExpr(stmt.condition, sv) : stmt.condition,
        update: stmt.update ? rewriteSuperCtorArrowExpr(stmt.update, sv) : stmt.update,
        body: rewriteSuperCtorArrowStmt(stmt.body, sv),
      };
    case "Throw":
      return { ...stmt, value: rewriteSuperCtorArrowExpr(stmt.value, sv) };
    default:
      return mapChildren(stmt, s => rewriteSuperCtorArrowStmt(s, sv), e => rewriteSuperCtorArrowExpr(e, sv));
  }
}

function rewriteSuperCtorArrowExpr(expr: IRExpression, sv: string): IRExpression {
  // Delegate super property access / super[expr] to existing rewriter
  if (expr.kind === "Call" && expr.callee.kind === "PropertyAccess"
      && expr.callee.object.kind === "Identifier" && expr.callee.object.name === "super") {
    return rewriteSuperPropInExpr(expr, sv);
  }
  if (expr.kind === "PropertyAccess" && expr.object.kind === "Identifier" && expr.object.name === "super") {
    return rewriteSuperPropInExpr(expr, sv);
  }
  if (expr.kind === "ElementAccess" && expr.object.kind === "Identifier" && expr.object.name === "super") {
    return rewriteSuperPropInExpr(expr, sv);
  }

  // super(args) as expression — this is tricky; we can't easily do side effects in
  // expression position. But super() in JS evaluates to `this` after binding, so
  // we leave it to be handled via statement rewriting (Return case above).
  // For other expression positions, fall through to default recursion.

  switch (expr.kind) {
    case "Call":
      return mapCall(expr, e => rewriteSuperCtorArrowExpr(e, sv));
    case "BinaryOp":
      return { ...expr, left: rewriteSuperCtorArrowExpr(expr.left, sv), right: rewriteSuperCtorArrowExpr(expr.right, sv) };
    case "UnaryOp":
      return { ...expr, operand: rewriteSuperCtorArrowExpr(expr.operand, sv) };
    case "Assignment":
      return { ...expr, target: rewriteSuperCtorArrowExpr(expr.target, sv), value: rewriteSuperCtorArrowExpr(expr.value, sv) };
    case "PropertyAccess":
      return { ...expr, object: rewriteSuperCtorArrowExpr(expr.object, sv) };
    case "ElementAccess":
      return { ...expr, object: rewriteSuperCtorArrowExpr(expr.object, sv), index: rewriteSuperCtorArrowExpr(expr.index, sv) };
    case "Conditional":
      return { ...expr, condition: rewriteSuperCtorArrowExpr(expr.condition, sv), consequent: rewriteSuperCtorArrowExpr(expr.consequent, sv), alternate: rewriteSuperCtorArrowExpr(expr.alternate, sv) };
    case "ObjectLiteral":
      return { ...expr, properties: expr.properties.map((p: any) => ({ ...p, value: rewriteSuperCtorArrowExpr(p.value, sv) })) };
    case "ArrayLiteral":
      return { ...expr, elements: expr.elements.map((e: any) => e ? rewriteSuperCtorArrowExpr(e, sv) : e) };
    case "New":
      return { ...expr, callee: rewriteSuperCtorArrowExpr(expr.callee, sv), args: expr.args.map((a: any) => rewriteSuperCtorArrowExpr(a, sv)) };
    case "Function":
      // Nested arrow functions also inherit super lexically
      if (expr.isArrow) {
        return { ...expr, body: rewriteSuperCallsForCtorArrow(expr.body, sv) };
      }
      return expr;
    default:
      return mapChildren(expr, s => rewriteSuperCtorArrowStmt(s, sv), e => rewriteSuperCtorArrowExpr(e, sv));
  }
}

/** Convert super(args) call expression into a list of statements:
 *  1. const $superResult = $sv.call(this, ...args);  (parent ctor runs, side effects happen)
 *  2. Check $superCalled — throw ReferenceError if already called
 *  3. $runtime_copyProperties(this, $superResult);   (bind result to this)
 *  4. $superCalled = true */
function superCallToStatements(callExpr: IRExpression & { kind: "Call" }, sv: string): IRStatement[] {
  const superCall: IRExpression = {
    kind: "Call", strategy: DYNAMIC,
    callee: { kind: "Identifier", name: sv, binding: "local" as const, strategy: DYNAMIC },
    thisArg: { kind: "Identifier", name: "this", binding: "local" as const, strategy: DYNAMIC },
    args: callExpr.args.map(a => rewriteSuperCtorArrowExpr(a, sv)),
  };
  return [
    // Call parent constructor first (side effects must run)
    { kind: "VarDecl", name: "$superResult", declKind: "const" as const, init: superCall, strategy: DYNAMIC },
    // Guard: if $superCalled, throw ReferenceError (binding fails if already bound)
    ...superCalledGuardStmts(),
    // Bind result to this
    {
      kind: "ExpressionStmt",
      expression: {
        kind: "Call", strategy: DYNAMIC,
        callee: { kind: "Identifier", name: "$runtime_copyProperties", binding: "local" as const, strategy: DYNAMIC },
        thisArg: null,
        args: [
          { kind: "Identifier", name: "this", binding: "local" as const, strategy: DYNAMIC },
          { kind: "Identifier", name: "$superResult", binding: "local" as const, strategy: DYNAMIC },
        ],
      },
    },
    // Set $superCalled = true
    ...superCalledSetStmts(),
  ];
}

/** Emit IR statements that check $superCalled and throw ReferenceError if true */
function superCalledGuardStmts(): IRStatement[] {
  return [{
    kind: "If",
    condition: { kind: "Identifier", name: "$superCalled", binding: "local" as const, strategy: DYNAMIC },
    then: {
      kind: "ExpressionStmt",
      expression: {
        kind: "Call", strategy: DYNAMIC, thisArg: null,
        callee: { kind: "Identifier", name: "$runtime_throwReferenceError", binding: "global", strategy: DYNAMIC },
        args: [{ kind: "Literal", value: "super() is already called", strategy: DYNAMIC }],
      },
    },
    else_: null,
  }];
}

/** Emit IR statements that set $superCalled = true */
function superCalledSetStmts(): IRStatement[] {
  return [{
    kind: "ExpressionStmt",
    expression: {
      kind: "Assignment", op: "=" as const, strategy: DYNAMIC,
      target: { kind: "Identifier", name: "$superCalled", binding: "local" as const, strategy: DYNAMIC },
      value: { kind: "Literal", value: true, strategy: DYNAMIC },
    },
  }];
}

/** Convert super(args) call in statement context into a Block */
function superCallToBlock(callExpr: IRExpression & { kind: "Call" }, sv: string): IRStatement {
  return { kind: "Block", body: superCallToStatements(callExpr, sv) };
}

function rewriteSuperInStmt(stmt: IRStatement, sv: string): IRStatement {
  // An empty statement, as in while (x);, is lowered to null
  if (stmt == null) return stmt;
  switch (stmt.kind) {
    case "ExpressionStmt":
      if (stmt.expression.kind === "Call" && stmt.expression.callee.kind === "Identifier" && stmt.expression.callee.name === "super") {
        // this = bindSuper(this, superConstruct(this, $sv, ...args))
        const runtime = (name: string, args: IRExpression[]): IRExpression => ({
          kind: "Call", strategy: DYNAMIC, thisArg: null, args,
          callee: { kind: "Identifier", name: `$runtime_${name}`, binding: "local", strategy: DYNAMIC },
        });
        const parent: IRExpression = { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC };
        const made = runtime("superConstruct", [thisRef(), parent, ...stmt.expression.args.map(a => rewriteSuperInExpr(a, sv))]);
        return {
          kind: "ExpressionStmt",
          expression: { kind: "Assignment", op: "=", target: thisRef(), value: runtime("bindSuper", [thisRef(), made]), strategy: DYNAMIC },
        };
      }
      return { ...stmt, expression: rewriteSuperInExpr(stmt.expression, sv) };
    case "VarDecl":
      return stmt.init ? { ...stmt, init: rewriteSuperInExpr(stmt.init, sv) } : stmt;
    case "Return":
      return stmt.value ? { ...stmt, value: rewriteSuperInExpr(stmt.value, sv) } : stmt;
    case "If":
      return {
        ...stmt,
        condition: rewriteSuperInExpr(stmt.condition, sv),
        then: rewriteSuperInStmt(stmt.then, sv),
        else_: stmt.else_ ? rewriteSuperInStmt(stmt.else_, sv) : stmt.else_,
      };
    case "Block":
      return { ...stmt, body: rewriteSuperCalls(stmt.body, sv) };
    case "While": case "DoWhile":
      return { ...stmt, condition: rewriteSuperInExpr(stmt.condition, sv), body: rewriteSuperInStmt(stmt.body, sv) };
    case "For":
      return {
        ...stmt,
        init: stmt.init ? rewriteSuperInStmt(stmt.init, sv) : stmt.init,
        condition: stmt.condition ? rewriteSuperInExpr(stmt.condition, sv) : stmt.condition,
        update: stmt.update ? rewriteSuperInExpr(stmt.update, sv) : stmt.update,
        body: rewriteSuperInStmt(stmt.body, sv),
      };
    case "Throw":
      return { ...stmt, value: rewriteSuperInExpr(stmt.value, sv) };
    default:
      return mapChildren(stmt, s => rewriteSuperInStmt(s, sv), e => rewriteSuperInExpr(e, sv));
  }
}

function rewriteSuperInExpr(expr: IRExpression, sv: string): IRExpression {
  // super(args) → $super(args) with this as thisArg
  if (expr.kind === "Call" && expr.callee.kind === "Identifier" && expr.callee.name === "super") {
    return {
      kind: "Call", strategy: DYNAMIC,
      callee: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
      thisArg: { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC },
      args: expr.args.map(a => rewriteSuperInExpr(a, sv)),
    };
  }

  // super.method(args) → $super.prototype.method.call(this, ...args)
  if (expr.kind === "Call" && expr.callee.kind === "PropertyAccess"
      && expr.callee.object.kind === "Identifier" && expr.callee.object.name === "super") {
    return {
      kind: "Call", strategy: DYNAMIC,
      callee: {
        kind: "PropertyAccess", property: "call", strategy: DYNAMIC,
        object: {
          kind: "PropertyAccess", property: expr.callee.property, strategy: DYNAMIC,
          object: {
            kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
            object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
          },
        },
      },
      thisArg: null,
      args: [
        { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC },
        ...expr.args.map(a => rewriteSuperInExpr(a, sv)),
      ],
    };
  }

  // super.prop (non-call) → $super.prototype.prop
  if (expr.kind === "PropertyAccess" && expr.object.kind === "Identifier" && expr.object.name === "super") {
    return superGet({
      kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
      object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
    }, stringKey(expr.property));
  }

  // super[expr] (non-call) → $super.prototype[expr]
  if (expr.kind === "ElementAccess" && expr.object.kind === "Identifier" && expr.object.name === "super") {
    return superGet({
      kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
      object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
    }, rewriteSuperInExpr(expr.index, sv));
  }

  // super.prop = value → Reflect.set($super.prototype, "prop", value, this)
  if (expr.kind === "Assignment" && expr.op === "=" && expr.target.kind === "PropertyAccess"
      && expr.target.object.kind === "Identifier" && expr.target.object.name === "super") {
    return superSet({
      kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
      object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
    }, stringKey(expr.target.property), rewriteSuperInExpr(expr.value, sv));
  }

  // Recurse into subexpressions
  switch (expr.kind) {
    case "Call":
      return mapCall(expr, e => rewriteSuperInExpr(e, sv));
    case "BinaryOp":
      return { ...expr, left: rewriteSuperInExpr(expr.left, sv), right: rewriteSuperInExpr(expr.right, sv) };
    case "UnaryOp":
      // delete super.x → throw ReferenceError (ES §12.5.3.2)
      if (expr.op === "delete" && expr.operand.kind === "PropertyAccess"
          && expr.operand.object.kind === "Identifier" && expr.operand.object.name === "super") {
        return {
          kind: "Call", strategy: DYNAMIC, thisArg: null,
          callee: { kind: "Identifier", name: "$runtime_throwReferenceError", binding: "global", strategy: DYNAMIC },
          args: [{ kind: "Literal", value: "Cannot delete super property", strategy: DYNAMIC }],
        } as any;
      }
      // delete super[expr] → throw ReferenceError (ES §12.5.3.2)
      if (expr.op === "delete" && expr.operand.kind === "ElementAccess"
          && expr.operand.object.kind === "Identifier" && expr.operand.object.name === "super") {
        return {
          kind: "Call", strategy: DYNAMIC, thisArg: null,
          callee: { kind: "Identifier", name: "$runtime_throwReferenceError", binding: "global", strategy: DYNAMIC },
          args: [{ kind: "Literal", value: "Cannot delete super property", strategy: DYNAMIC }],
        } as any;
      }
      return { ...expr, operand: rewriteSuperInExpr(expr.operand, sv) };
    case "Assignment":
      return { ...expr, target: rewriteSuperInExpr(expr.target, sv), value: rewriteSuperInExpr(expr.value, sv) };
    case "PropertyAccess":
      return { ...expr, object: rewriteSuperInExpr(expr.object, sv) };
    case "ElementAccess":
      return { ...expr, object: rewriteSuperInExpr(expr.object, sv), index: rewriteSuperInExpr(expr.index, sv) };
    case "Conditional":
      return { ...expr, condition: rewriteSuperInExpr(expr.condition, sv), consequent: rewriteSuperInExpr(expr.consequent, sv), alternate: rewriteSuperInExpr(expr.alternate, sv) };
    case "ObjectLiteral":
      return { ...expr, properties: expr.properties.map((p: any) => ({ ...p, value: rewriteSuperInExpr(p.value, sv) })) };
    case "ArrayLiteral":
      return { ...expr, elements: expr.elements.map((e: any) => e ? rewriteSuperInExpr(e, sv) : e) };
    case "New":
      return { ...expr, callee: rewriteSuperInExpr(expr.callee, sv), args: expr.args.map((a: any) => rewriteSuperInExpr(a, sv)) };
    case "Function":
      // Arrow functions lexically inherit super from enclosing scope
      if (expr.isArrow) {
        return { ...expr, body: rewriteSuperCalls(expr.body, sv) };
      }
      return expr;
    default:
      return mapChildren(expr, s => rewriteSuperInStmt(s, sv), e => rewriteSuperInExpr(e, sv));
  }
}
