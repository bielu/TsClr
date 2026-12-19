/**
 * Closure analysis utilities.
 * Finds variables captured by inner closures and detects nested function expressions.
 * Extracted from function-writer.ts — pure mechanical refactoring.
 */

import type { IRExpression, IRStatement } from "../ir/nodes";
import { propertyExpressions } from "../lowering/closure-analyzer";

/**
 * Find variables in a function body that are captured by inner closures.
 * Populates the capturedVars map with name -> slot index.
 */
export function findCapturedVars(body: IRStatement[], capturedVars: Map<string, number>): void {
  let slotIndex = 0;
  const findInStatements = (stmts: IRStatement[]) => {
    for (const stmt of stmts) {
      findCapturesInStatement(stmt, (name) => {
        if (!capturedVars.has(name)) {
          capturedVars.set(name, slotIndex++);
        }
      });
    }
  };
  findInStatements(body);
}

function findCapturesInStatement(stmt: IRStatement, addCapture: (name: string) => void): void {
  if (!stmt) return;
  switch (stmt.kind) {
    case "ExpressionStmt":
      findCapturesInExpression(stmt.expression, addCapture);
      break;
    case "VarDecl":
      if (stmt.init) findCapturesInExpression(stmt.init, addCapture);
      break;
    case "Return":
      if (stmt.value) findCapturesInExpression(stmt.value, addCapture);
      break;
    case "Block":
      for (const s of stmt.body) findCapturesInStatement(s, addCapture);
      break;
    case "If":
      findCapturesInExpression(stmt.condition, addCapture);
      findCapturesInStatement(stmt.then, addCapture);
      if (stmt.else_) findCapturesInStatement(stmt.else_, addCapture);
      break;
    case "While":
    case "DoWhile":
      findCapturesInExpression(stmt.condition, addCapture);
      findCapturesInStatement(stmt.body, addCapture);
      break;
    case "For":
      if (stmt.init) findCapturesInStatement(stmt.init, addCapture);
      if (stmt.condition) findCapturesInExpression(stmt.condition, addCapture);
      if (stmt.update) findCapturesInExpression(stmt.update, addCapture);
      findCapturesInStatement(stmt.body, addCapture);
      break;
    case "ForOf":
      findCapturesInExpression(stmt.iterable, addCapture);
      findCapturesInStatement(stmt.body, addCapture);
      break;
    case "FunctionDecl":
      // Function declarations can capture variables from the enclosing scope
      for (const name of stmt.closureCaptures) {
        addCapture(name);
      }
      break;
    case "Throw":
      findCapturesInExpression(stmt.value, addCapture);
      break;
    case "TryCatchFinally":
      for (const s of (stmt as any).tryBlock ?? []) findCapturesInStatement(s, addCapture);
      for (const s of (stmt as any).catchBlock ?? []) findCapturesInStatement(s, addCapture);
      for (const s of (stmt as any).finallyBlock ?? []) findCapturesInStatement(s, addCapture);
      break;
    case "ClassDecl":
      // What the class extends is read by its constructor and methods when they run. Each evaluation of the class
      // has its own, so it lives in the closure environment of the function that defines the class, like the class name
      if ((stmt as any).superClass) addCapture(`$super_${stmt.name}`);
      // The same goes for the names of computed fields, which are worked out once when the class is defined
      ((stmt as any).properties ?? []).forEach((p: any, i: number) => { if (p.isComputed && p.computedKey) addCapture(`$cpk_${stmt.name}_${i}`); });
      // Class constructor, methods, and property initializers can reference outer variables
      if (stmt.constructor) {
        for (const s of stmt.constructor.body) findCapturesInStatement(s, addCapture);
        // Propagate constructor's own closure captures (e.g., class self-name reference)
        for (const cap of stmt.constructor.closureCaptures ?? []) addCapture(cap);
      }
      for (const cap of stmt.fieldCaptures ?? []) addCapture(cap);
      // Propagate method outer captures (set by closure analyzer)
      for (const method of (stmt as any).methods ?? []) {
        for (const cap of (method as any)._outerCaptures ?? []) addCapture(cap);
      }
      for (const method of (stmt as any).staticMethods ?? []) {
        for (const cap of (method as any)._outerCaptures ?? []) addCapture(cap);
      }
      for (const prop of (stmt as any).properties ?? []) {
        if (prop.init) findCapturesInExpression(prop.init, addCapture);
      }
      for (const prop of (stmt as any).staticProperties ?? []) {
        if (prop.init) findCapturesInExpression(prop.init, addCapture);
      }
      break;
  }
}

function findCapturesInExpression(expr: IRExpression, addCapture: (name: string) => void): void {
  if (expr.kind === "Function") {
    for (const name of expr.closureCaptures) {
      addCapture(name);
    }
  }
  switch (expr.kind) {
    case "Call":
      findCapturesInExpression(expr.callee, addCapture);
      if (expr.thisArg) findCapturesInExpression(expr.thisArg, addCapture);
      for (const a of expr.args) findCapturesInExpression(a, addCapture);
      break;
    case "BinaryOp":
      findCapturesInExpression(expr.left, addCapture);
      findCapturesInExpression(expr.right, addCapture);
      break;
    case "Assignment":
      findCapturesInExpression(expr.target, addCapture);
      findCapturesInExpression(expr.value, addCapture);
      break;
    case "ObjectLiteral":
      for (const p of expr.properties) for (const e of propertyExpressions(p)) findCapturesInExpression(e, addCapture);
      break;
    case "ArrayLiteral":
      for (const e of expr.elements) if (e) findCapturesInExpression(e, addCapture);
      break;
    case "Conditional":
      findCapturesInExpression(expr.condition, addCapture);
      findCapturesInExpression(expr.consequent, addCapture);
      findCapturesInExpression(expr.alternate, addCapture);
      break;
    case "Logical":
      findCapturesInExpression(expr.left, addCapture);
      findCapturesInExpression(expr.right, addCapture);
      break;
    case "PropertyAccess":
      findCapturesInExpression(expr.object, addCapture);
      break;
    case "ElementAccess":
      findCapturesInExpression(expr.object, addCapture);
      findCapturesInExpression(expr.index, addCapture);
      break;
    case "New":
      findCapturesInExpression(expr.callee, addCapture);
      for (const a of expr.args) findCapturesInExpression(a, addCapture);
      break;
    case "UnaryOp":
    case "UpdateOp":
    case "TypeOf":
      findCapturesInExpression(expr.operand, addCapture);
      break;
    case "TemplateLiteral":
      for (const e of expr.expressions) findCapturesInExpression(e, addCapture);
      break;
    case "Spread":
      findCapturesInExpression(expr.argument, addCapture);
      break;
    case "InstanceOf":
      findCapturesInExpression(expr.left, addCapture);
      findCapturesInExpression(expr.right, addCapture);
      break;
    case "Boxing":
    case "Unboxing":
      findCapturesInExpression(expr.inner, addCapture);
      break;
  }
}

/** Check if an IR statement contains nested function expressions or declarations */
export function hasNestedFunctions(stmt: any): boolean {
  if (!stmt) return false;
  if (stmt.kind === "FunctionDecl") return true;
  if (stmt.kind === "ExpressionStmt" && hasNestedFunctionsExpr(stmt.expression)) return true;
  if (stmt.kind === "Return" && stmt.value && hasNestedFunctionsExpr(stmt.value)) return true;
  if (stmt.kind === "VarDecl" && stmt.init && hasNestedFunctionsExpr(stmt.init)) return true;
  if (stmt.kind === "Block") return stmt.body?.some((s: any) => hasNestedFunctions(s)) ?? false;
  if (stmt.kind === "If") return hasNestedFunctions(stmt.then) || hasNestedFunctions(stmt.else_);
  if (stmt.kind === "For") return hasNestedFunctions(stmt.body) || (stmt.init && hasNestedFunctions(stmt.init));
  if (stmt.kind === "While" || stmt.kind === "DoWhile") return hasNestedFunctions(stmt.body);
  if (stmt.kind === "ForOf") return hasNestedFunctions(stmt.body);
  if (stmt.kind === "TryCatchFinally") {
    return stmt.tryBlock?.some((s: any) => hasNestedFunctions(s))
      || stmt.catchBlock?.some((s: any) => hasNestedFunctions(s))
      || stmt.finallyBlock?.some((s: any) => hasNestedFunctions(s));
  }
  return false;
}

function hasNestedFunctionsExpr(expr: any): boolean {
  if (!expr) return false;
  if (expr.kind === "Function") return true;
  if (expr.kind === "Call") return hasNestedFunctionsExpr(expr.callee) || expr.args?.some((a: any) => hasNestedFunctionsExpr(a));
  if (expr.kind === "New") return expr.args?.some((a: any) => hasNestedFunctionsExpr(a));
  if (expr.kind === "BinaryOp") return hasNestedFunctionsExpr(expr.left) || hasNestedFunctionsExpr(expr.right);
  if (expr.kind === "UnaryOp" || expr.kind === "UpdateOp" || expr.kind === "TypeOf") return hasNestedFunctionsExpr(expr.operand);
  if (expr.kind === "TemplateLiteral") return expr.expressions?.some((e: any) => hasNestedFunctionsExpr(e));
  if (expr.kind === "Spread") return hasNestedFunctionsExpr(expr.argument);
  if (expr.kind === "InstanceOf") return hasNestedFunctionsExpr(expr.left) || hasNestedFunctionsExpr(expr.right);
  if (expr.kind === "Boxing" || expr.kind === "Unboxing") return hasNestedFunctionsExpr(expr.inner);
  if (expr.kind === "Assignment") return hasNestedFunctionsExpr(expr.value);
  if (expr.kind === "Conditional") return hasNestedFunctionsExpr(expr.condition) || hasNestedFunctionsExpr(expr.consequent) || hasNestedFunctionsExpr(expr.alternate);
  if (expr.kind === "ArrayLiteral") return expr.elements?.some((e: any) => hasNestedFunctionsExpr(e));
  if (expr.kind === "ObjectLiteral") return expr.properties?.some((p: any) => propertyExpressions(p).some(hasNestedFunctionsExpr));
  if (expr.kind === "PropertyAccess") return hasNestedFunctionsExpr(expr.object);
  if (expr.kind === "ElementAccess") return hasNestedFunctionsExpr(expr.object) || hasNestedFunctionsExpr(expr.index);
  return false;
}
