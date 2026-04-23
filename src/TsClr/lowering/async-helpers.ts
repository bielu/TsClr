/**
 * Shared helpers for async/generator function desugaring.
 */

import * as ts from "typescript";
import type { IRStatement, IRExpression } from "../ir/nodes";
import type { LoweringContext } from "./lowerer";
import { DYNAMIC } from "./lowerer";

/**
 * Unified wrapper for function bodies that handles async, generator, and
 * destructuring injection in the correct order.
 *
 * Call sites should pass the raw lowered body and this function applies:
 * - param destructuring (for sync, non-generator functions)
 * - async wrapping (wrapReturnsInPromise + implicit return + try/catch)
 * - generator wrapping (wrapGeneratorBody + closure captures for destructured vars)
 */
export function wrapFunctionBody(
  body: IRStatement[],
  params: ts.NodeArray<ts.ParameterDeclaration>,
  ctx: LoweringContext,
  options: { isAsync: boolean; isGenerator: boolean; addImplicitAsyncReturn?: boolean },
): IRStatement[] {
  const { isAsync, isGenerator, addImplicitAsyncReturn = true } = options;

  // For non-generators, non-async: inject destructuring into method body
  if (!isGenerator && !isAsync) {
    body = ctx.injectParamDestructuring(params, body);
  }

  if (isAsync) {
    body = wrapReturnsInPromise(body);
    // Inject param destructuring inside the async body so TDZ errors become Promise rejections
    body = ctx.injectParamDestructuring(params, body);
    if (addImplicitAsyncReturn) {
      // Add implicit Promise.resolve(undefined) at end for async functions
      // (in case there's no explicit return)
      body.push({
        kind: "Return",
        value: {
          kind: "Call", strategy: DYNAMIC,
          callee: { kind: "PropertyAccess", property: "resolve", strategy: DYNAMIC, object: { kind: "Identifier", name: "Promise", binding: "global", strategy: DYNAMIC } },
          thisArg: { kind: "Identifier", name: "Promise", binding: "global", strategy: DYNAMIC },
          args: [{ kind: "Literal", value: undefined, strategy: DYNAMIC }],
        },
      });
    }
    // Wrap in try/catch so uncaught exceptions become Promise.reject(error)
    body = wrapAsyncBodyInTryCatch(body);
  }

  if (isGenerator) {
    body = wrapGeneratorBody(body);
    // Inject destructuring AFTER wrapping — runs on function call, not on .next()
    const preLen = body.length;
    body = ctx.injectParamDestructuring(params, body);
    // Find names declared by the injected destructuring and add to generator body closures
    if (body.length > preLen) {
      const injectedVarNames: string[] = [];
      for (let si = 0; si < body.length - preLen; si++) {
        const s = body[si] as any;
        if (s.kind === "VarDecl") injectedVarNames.push(s.name);
      }
      // The generator body is inside: Return -> Call -> Function(body)
      const retStmt = body.find((s: any) => s.kind === "Return") as any;
      if (retStmt?.value?.args?.[0]?.kind === "Function") {
        const genBodyFn = retStmt.value.args[0];
        genBodyFn.closureCaptures = [...(genBodyFn.closureCaptures || []), ...injectedVarNames];
      }
    }
  }

  return body;
}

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

function promiseReject(value: IRExpression): IRExpression {
  return {
    kind: "Call", strategy: DYNAMIC,
    callee: {
      kind: "PropertyAccess", property: "reject", strategy: DYNAMIC,
      object: { kind: "Identifier", name: "Promise", binding: "global", strategy: DYNAMIC },
    },
    thisArg: { kind: "Identifier", name: "Promise", binding: "global", strategy: DYNAMIC },
    args: [value],
  };
}

/**
 * Wrap an async function body in try/catch so uncaught exceptions become
 * Promise.reject(error) instead of propagating as CLR exceptions.
 * This must be called AFTER wrapReturnsInPromise.
 */
export function wrapAsyncBodyInTryCatch(body: IRStatement[]): IRStatement[] {
  const catchParam = "$async_err";
  return [{
    kind: "TryCatchFinally",
    tryBlock: body,
    catchParam,
    catchBlock: [{
      kind: "Return",
      value: promiseReject({ kind: "Identifier", name: catchParam, binding: "local", strategy: DYNAMIC }),
    }],
    finallyBlock: null,
  }];
}

// --- Generator body wrapping (moved from statements/functions.ts) ---

/** Find $pN identifier references in IR statements (for generator body closure captures) */
function findPNCaptures(stmts: IRStatement[]): string[] {
  const pNPattern = /^\$p\d+$/;
  const refs = new Set<string>();
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.kind === 'Identifier' && pNPattern.test(node.name)) refs.add(node.name);
    // Don't recurse into nested Function bodies (they have their own scope)
    if (node.kind === 'Function' || node.kind === 'FunctionDecl') return;
    for (const k of Object.keys(node)) {
      if (k === 'strategy' || k === 'loc') continue;
      const v = node[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') walk(v);
    }
  };
  stmts.forEach(walk);
  return [...refs];
}

/**
 * Wrap a generator body: inject $yield collector, run body, return iterator.
 *
 * Original: function* g(params) { yield 1; yield 2; }
 * Becomes:  function g(params) {
 *             return $runtime_createLazyIterator(($yield, $genArgs) => { ... }, this, arguments)
 *           }
 */
export function wrapGeneratorBody(body: IRStatement[]): IRStatement[] {
  const rewrittenBody = rewriteGeneratorReturns(body);

  const bodyWithArgs: IRStatement[] = [
    {
      kind: "VarDecl", name: "arguments", declKind: "var" as const, strategy: DYNAMIC,
      init: { kind: "Identifier", name: "$genArgs", binding: "local", strategy: DYNAMIC },
    },
    ...rewrittenBody,
  ];

  return [
    {
      kind: "Return",
      value: {
        kind: "Call", strategy: DYNAMIC, thisArg: null,
        callee: { kind: "Identifier", name: "$runtime_createLazyIterator", binding: "global", strategy: DYNAMIC },
        args: [
          {
            kind: "Function", name: "$generatorBody",
            params: [
              { name: "$yield", defaultValue: null, isRest: false },
              { name: "$genArgs", defaultValue: null, isRest: false },
            ],
            body: bodyWithArgs,
            isArrow: false, isGenerator: false, isAsync: false,
            closureCaptures: findPNCaptures(rewrittenBody),
            strategy: DYNAMIC,
          },
          { kind: "Identifier", name: "this", binding: "local", strategy: DYNAMIC },
          { kind: "Identifier", name: "arguments", binding: "local", strategy: DYNAMIC },
        ],
      },
    },
  ];
}

/** Rewrite return statements in generator bodies to yield the value and then
 * return the iterator. This preserves early-exit behavior while ensuring the
 * generator always returns an iterator.
 *
 * `return yield X` -> `$yield(X); return`
 * `return X` -> `$yield(X); return`
 * `return` -> `return`
 */
function rewriteGeneratorReturns(stmts: IRStatement[]): IRStatement[] {
  const result: IRStatement[] = [];
  for (const stmt of stmts) {
    rewriteGeneratorReturn(stmt, result);
  }
  return result;
}

function rewriteGeneratorReturn(stmt: IRStatement, out: IRStatement[]): void {
  if (stmt.kind === "Return") {
    if (stmt.value) {
      out.push({
        kind: "ExpressionStmt",
        expression: {
          kind: "Call", strategy: DYNAMIC, thisArg: null,
          callee: { kind: "Identifier", name: "$yield", binding: "local", strategy: DYNAMIC },
          args: [stmt.value, { kind: "Literal", value: true, strategy: DYNAMIC }],
        },
      });
    }
    out.push({ kind: "Return", value: null });
    return;
  }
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
