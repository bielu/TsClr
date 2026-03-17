/**
 * Shared helpers for async function desugaring.
 */

import type { IRStatement, IRExpression } from "../ir/nodes";
import { DYNAMIC } from "./lowerer";

/** Wrap all Return statements in a body to return Promise.resolve(value) */
export function wrapReturnsInPromise(stmts: IRStatement[]): IRStatement[] {
  return stmts.map(s => wrapReturnStmt(s));
}

function wrapReturnStmt(stmt: IRStatement): IRStatement {
  if (stmt.kind === "Return" && stmt.value) {
    return { kind: "Return", value: promiseResolve(stmt.value) };
  }
  if (stmt.kind === "Return" && !stmt.value) {
    return { kind: "Return", value: promiseResolve({ kind: "Literal", value: undefined, strategy: DYNAMIC }) };
  }
  if (stmt.kind === "If") {
    return { ...stmt, then: wrapReturnStmt(stmt.then), else_: stmt.else_ ? wrapReturnStmt(stmt.else_) : null };
  }
  if (stmt.kind === "Block") {
    return { ...stmt, body: wrapReturnsInPromise(stmt.body) };
  }
  return stmt;
}

function promiseResolve(value: IRExpression): IRExpression {
  return {
    kind: "Call", strategy: DYNAMIC,
    callee: {
      kind: "PropertyAccess", property: "resolve", strategy: DYNAMIC,
      object: { kind: "Identifier", name: "Promise", binding: "global", strategy: DYNAMIC },
    },
    thisArg: { kind: "Identifier", name: "Promise", binding: "global", strategy: DYNAMIC },
    args: [value],
  };
}
