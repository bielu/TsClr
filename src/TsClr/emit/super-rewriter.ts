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
    case "ForOf":
      return { ...stmt, body: rewriteSuperPropInStmt(stmt.body, sv) };
    case "Throw":
      return { ...stmt, value: rewriteSuperPropInExpr(stmt.value, sv) };
    default:
      return stmt;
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
    return {
      kind: "PropertyAccess", property: expr.property, strategy: DYNAMIC,
      object: {
        kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
        object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
      },
    };
  }

  // super[expr] (non-call) → $super.prototype[expr]
  if (expr.kind === "ElementAccess" && expr.object.kind === "Identifier" && expr.object.name === "super") {
    return {
      ...expr,
      object: {
        kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
        object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
      },
      index: rewriteSuperPropInExpr(expr.index, sv),
    };
  }

  // Do NOT rewrite super() — leave it for the expression-writer

  // Recurse into subexpressions
  switch (expr.kind) {
    case "Call":
      return { ...expr, callee: rewriteSuperPropInExpr(expr.callee, sv), args: expr.args.map(a => rewriteSuperPropInExpr(a, sv)) };
    case "BinaryOp":
      return { ...expr, left: rewriteSuperPropInExpr(expr.left, sv), right: rewriteSuperPropInExpr(expr.right, sv) };
    case "UnaryOp":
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
        return { ...expr, body: rewriteSuperCallsForCtorArrow(expr.body, sv) };
      }
      return expr;
    default:
      return expr;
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
    case "ForOf":
      return { ...stmt, body: rewriteSuperCtorArrowStmt(stmt.body, sv) };
    case "Throw":
      return { ...stmt, value: rewriteSuperCtorArrowExpr(stmt.value, sv) };
    default:
      return stmt;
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
      return { ...expr, callee: rewriteSuperCtorArrowExpr(expr.callee, sv), args: expr.args.map(a => rewriteSuperCtorArrowExpr(a, sv)) };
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
      return expr;
  }
}

/** Convert super(args) call expression into a list of statements:
 *  1. const $superResult = $sv.call(this, ...args);
 *  2. $runtime_copyProperties(this, $superResult); */
function superCallToStatements(callExpr: IRExpression & { kind: "Call" }, sv: string): IRStatement[] {
  const superCall: IRExpression = {
    kind: "Call", strategy: DYNAMIC,
    callee: { kind: "Identifier", name: sv, binding: "local" as const, strategy: DYNAMIC },
    thisArg: { kind: "Identifier", name: "this", binding: "local" as const, strategy: DYNAMIC },
    args: callExpr.args.map(a => rewriteSuperCtorArrowExpr(a, sv)),
  };
  return [
    { kind: "VarDecl", name: "$superResult", declKind: "const" as const, init: superCall, strategy: DYNAMIC },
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
  ];
}

/** Convert super(args) call in statement context into a Block */
function superCallToBlock(callExpr: IRExpression & { kind: "Call" }, sv: string): IRStatement {
  return { kind: "Block", body: superCallToStatements(callExpr, sv) };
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

  // super[expr] (non-call) → $super.prototype[expr]
  if (expr.kind === "ElementAccess" && expr.object.kind === "Identifier" && expr.object.name === "super") {
    return {
      ...expr,
      object: {
        kind: "PropertyAccess", property: "prototype", strategy: DYNAMIC,
        object: { kind: "Identifier", name: sv, binding: "local", strategy: DYNAMIC },
      },
      index: rewriteSuperInExpr(expr.index, sv),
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
    case "Function":
      // Arrow functions lexically inherit super from enclosing scope
      if (expr.isArrow) {
        return { ...expr, body: rewriteSuperCalls(expr.body, sv) };
      }
      return expr;
    default:
      return expr;
  }
}
