/**
 * Super call rewriting for class inheritance.
 * Transforms super(args) and super.method(args) in IR to use
 * the stored superclass variable reference.
 */

import type { IRExpression, IRStatement } from "../ir/nodes";
import { DYNAMIC } from "../ir/nodes";

/** Rewrite super(args) calls to $superVar.call(this, ...args) and
 *  super.method(args) to $superVar.prototype.method.call(this, ...args) */
export function rewriteSuperCalls(stmts: IRStatement[], superVarName: string): IRStatement[] {
  return stmts.map(s => rewriteSuperInStmt(s, superVarName));
}

function rewriteSuperInStmt(stmt: IRStatement, sv: string): IRStatement {
  switch (stmt.kind) {
    case "ExpressionStmt":
      if (stmt.expression.kind === "Call" && stmt.expression.callee.kind === "Identifier" && stmt.expression.callee.name === "super") {
        const superCall = rewriteSuperInExpr(stmt.expression, sv);
        return {
          kind: "Block",
          body: [
            { kind: "VarDecl", name: "$superResult", declKind: "const" as const, init: superCall, strategy: DYNAMIC },
            {
              kind: "ExpressionStmt",
              expression: {
                kind: "Call", strategy: DYNAMIC,
                callee: { kind: "Identifier", name: "$runtime_copyProperties", binding: "local", strategy: DYNAMIC },
                thisArg: null,
                args: [
                  { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC },
                  { kind: "Identifier", name: "$superResult", binding: "local", strategy: DYNAMIC },
                ],
              },
            },
          ],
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
    case "ForOf":
      return { ...stmt, body: rewriteSuperInStmt(stmt.body, sv) };
    case "Throw":
      return { ...stmt, value: rewriteSuperInExpr(stmt.value, sv) };
    default:
      return stmt;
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
    return {
      kind: "PropertyAccess", property: expr.property, strategy: DYNAMIC,
      object: {
        kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
        object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
      },
    };
  }

  // Recurse into subexpressions
  switch (expr.kind) {
    case "Call":
      return { ...expr, callee: rewriteSuperInExpr(expr.callee, sv), args: expr.args.map(a => rewriteSuperInExpr(a, sv)) };
    case "BinaryOp":
      return { ...expr, left: rewriteSuperInExpr(expr.left, sv), right: rewriteSuperInExpr(expr.right, sv) };
    case "UnaryOp":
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
    default:
      return expr;
  }
}
