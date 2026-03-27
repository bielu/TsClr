import * as ts from "typescript";
import type { IRStatement } from "../../ir/nodes";
import type { StatementLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";
import { wrapReturnsInPromise } from "../async-helpers";

export const functionDeclarationLowerer: StatementLowerer = {
  isMatch: (node) => ts.isFunctionDeclaration(node),
  lower: (node, ctx) => {
    const fn = node as ts.FunctionDeclaration;
    const name = fn.name?.text ?? "<anonymous>";
    const isAsync = !!fn.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword);
    const isGenerator = !!fn.asteriskToken;
    let body = fn.body ? ctx.lowerStatements(fn.body.statements) : [];
    body = ctx.injectParamDestructuring(fn.parameters, body);

    if (isAsync) body = wrapReturnsInPromise(body);
    if (isGenerator) body = wrapGeneratorBody(body);

    return {
      kind: "FunctionDecl", name,
      params: ctx.lowerParams(fn.parameters), body,
      isArrow: false, isGenerator, isAsync,
      closureCaptures: [], strategy: DYNAMIC,
    };
  },
};

/**
 * Wrap a generator body: inject $yield collector, run body, return iterator.
 *
 * Original: function* g(params) { yield 1; yield 2; }
 * Becomes:  function g(params) {
 *             const [$collector, $yield] = $runtime_createYieldCollector();
 *             { yield 1; yield 2; }  // yields call $yield() which adds to $collector
 *             return $runtime_createIterator($collector);
 *           }
 */
export function wrapGeneratorBody(body: IRStatement[]): IRStatement[] {
  // Wrap the generator body in a function that receives $yield as a parameter.
  // The body is NOT executed immediately — it's passed to createLazyIterator
  // which runs it lazily, pausing at each yield.

  // Rewrite yield expressions: yield X → $yield(X)
  // $yield will be provided as a parameter to the body function
  const rewrittenBody = rewriteGeneratorReturns(body);

  // Save the original arguments object before wrapping in the body function,
  // then restore it inside the body so the generator sees the right arguments.
  const bodyWithArgs: IRStatement[] = [
    // var arguments = $savedArgs;
    {
      kind: "VarDecl", name: "arguments", declKind: "var" as const, strategy: DYNAMIC,
      init: { kind: "Identifier", name: "$savedArgs", binding: "local", strategy: DYNAMIC },
    },
    ...rewrittenBody,
  ];

  return [
    // const $savedArgs = arguments;
    {
      kind: "VarDecl", name: "$savedArgs", declKind: "const" as const, strategy: DYNAMIC,
      init: { kind: "Identifier", name: "arguments", binding: "local", strategy: DYNAMIC },
    },
    // return $runtime_createLazyIterator(($yield) => { var arguments = $savedArgs; ...body... }, this)
    {
      kind: "Return",
      value: {
        kind: "Call", strategy: DYNAMIC, thisArg: null,
        callee: { kind: "Identifier", name: "$runtime_createLazyIterator", binding: "global", strategy: DYNAMIC },
        args: [
          // Body function: receives $yield as first arg
          {
            kind: "Function", name: "$generatorBody",
            params: [{ name: "$yield", defaultValue: null, isRest: false }],
            body: bodyWithArgs,
            isArrow: false, isGenerator: false, isAsync: false,
            closureCaptures: [],
            strategy: DYNAMIC,
          },
          // thisArg
          { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC },
        ],
      },
    },
  ];
}

/** Rewrite return statements in generator bodies to yield the value and then
 * return the iterator. This preserves early-exit behavior while ensuring the
 * generator always returns an iterator.
 *
 * `return yield X` → `$yield(X); return $runtime_createIterator($collector)`
 * `return X` → `$yield(X); return $runtime_createIterator($collector)`
 * `return` → `return $runtime_createIterator($collector)`
 */
function rewriteGeneratorReturns(stmts: IRStatement[]): IRStatement[] {
  const result: IRStatement[] = [];
  for (const stmt of stmts) {
    rewriteGeneratorReturn(stmt, result);
  }
  return result;
}

const CREATE_ITERATOR_RETURN: IRStatement = {
  kind: "Return",
  value: {
    kind: "Call", strategy: DYNAMIC, thisArg: null,
    callee: { kind: "Identifier", name: "$runtime_createIterator", binding: "global", strategy: DYNAMIC },
    args: [{ kind: "Identifier", name: "$collector", binding: "local", strategy: DYNAMIC }],
  },
};

function rewriteGeneratorReturn(stmt: IRStatement, out: IRStatement[]): void {
  if (stmt.kind === "Return") {
    if (stmt.value) {
      // Execute the return expression (which may contain $yield calls) as a side effect
      out.push({ kind: "ExpressionStmt", expression: stmt.value });
    }
    // Return the iterator
    out.push(CREATE_ITERATOR_RETURN);
    return;
  }
  // Recurse into compound statements
  if (stmt.kind === "Block") {
    out.push({ ...stmt, body: rewriteGeneratorReturnBlock(stmt.body) });
    return;
  }
  if (stmt.kind === "If") {
    out.push({
      ...stmt,
      then: rewriteGeneratorReturnSingle(stmt.then),
      else_: stmt.else_ ? rewriteGeneratorReturnSingle(stmt.else_) : null,
    });
    return;
  }
  if (stmt.kind === "While" || stmt.kind === "DoWhile") {
    out.push({ ...stmt, body: rewriteGeneratorReturnSingle(stmt.body) });
    return;
  }
  if (stmt.kind === "For") {
    out.push({ ...stmt, body: rewriteGeneratorReturnSingle(stmt.body) });
    return;
  }
  if (stmt.kind === "ForOf") {
    out.push({ ...stmt, body: rewriteGeneratorReturnSingle(stmt.body) });
    return;
  }
  out.push(stmt);
}

function rewriteGeneratorReturnBlock(stmts: IRStatement[]): IRStatement[] {
  const result: IRStatement[] = [];
  for (const s of stmts) rewriteGeneratorReturn(s, result);
  return result;
}

function rewriteGeneratorReturnSingle(stmt: IRStatement): IRStatement {
  const out: IRStatement[] = [];
  rewriteGeneratorReturn(stmt, out);
  if (out.length === 1) return out[0];
  return { kind: "Block", body: out };
}

