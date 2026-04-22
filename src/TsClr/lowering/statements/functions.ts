import * as ts from "typescript";
import type { IRStatement } from "../../ir/nodes";
import type { StatementLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC, hasStrictDirective } from "../lowerer";
import { wrapReturnsInPromise, wrapAsyncBodyInTryCatch } from "../async-helpers";

export const functionDeclarationLowerer: StatementLowerer = {
  isMatch: (node) => ts.isFunctionDeclaration(node),
  lower: (node, ctx) => {
    const fn = node as ts.FunctionDeclaration;
    const name = fn.name?.text ?? "<anonymous>";
    const isAsync = !!fn.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword);
    const isGenerator = !!fn.asteriskToken;

    // Detect strict mode BEFORE lowering body so inner functions inherit it
    const hasOwnStrict = fn.body ? hasStrictDirective(fn.body.statements) : false;
    const isStrict = ctx.isStrictContext || hasOwnStrict;

    // Temporarily set strict/generator context for body lowering
    const prevStrict = ctx.isStrictContext;
    const prevGenerator = ctx.isGeneratorContext;
    if (isStrict) ctx.isStrictContext = true;
    ctx.isGeneratorContext = isGenerator; // Reset for non-generators

    let body = fn.body ? ctx.lowerStatements(fn.body.statements) : [];
    // For generators: inject destructuring AFTER wrapping so it runs eagerly at call time
    // For async: inject INSIDE the try/catch so TDZ errors become Promise rejections
    if (!isGenerator && !isAsync) body = ctx.injectParamDestructuring(fn.parameters, body);

    ctx.isStrictContext = prevStrict;
    ctx.isGeneratorContext = prevGenerator;

    if (isAsync) {
      body = wrapReturnsInPromise(body);
      // Inject param destructuring inside the async body so TDZ errors are Promise rejections
      body = ctx.injectParamDestructuring(fn.parameters, body);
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
      // Wrap in try/catch so uncaught exceptions become Promise.reject(error)
      body = wrapAsyncBodyInTryCatch(body);
    }
    if (isGenerator) {
      body = wrapGeneratorBody(body);
      // Inject destructuring AFTER wrapping — runs on function call, not on .next()
      const preLen = body.length;
      body = ctx.injectParamDestructuring(fn.parameters, body);
      // Find names declared by the injected destructuring and add to generator body closures
      if (body.length > preLen) {
        const injectedVarNames: string[] = [];
        for (let si = 0; si < body.length - preLen; si++) {
          const s = body[si] as any;
          if (s.kind === "VarDecl") injectedVarNames.push(s.name);
        }
        // The generator body is inside: Return → Call → Function(body)
        const retStmt = body.find((s: any) => s.kind === "Return") as any;
        if (retStmt?.value?.args?.[0]?.kind === "Function") {
          const genBodyFn = retStmt.value.args[0];
          genBodyFn.closureCaptures = [...(genBodyFn.closureCaptures || []), ...injectedVarNames];
        }
      }
    }

    return {
      kind: "FunctionDecl", name,
      params: ctx.lowerParams(fn.parameters), body,
      isArrow: false, isGenerator, isAsync, isStrict,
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

export function wrapGeneratorBody(body: IRStatement[]): IRStatement[] {
  // Wrap the generator body in a function that receives $yield and $genArgs as parameters.
  // The body is NOT executed immediately — it's passed to createLazyIterator
  // which runs it lazily, pausing at each yield.

  const rewrittenBody = rewriteGeneratorReturns(body);

  // The body function receives ($yield, $genArgs). Restore `arguments` from $genArgs.
  // $pN references (from injectParamDestructuring) are captured from the outer function
  // via the closure environment — the function writer handles param extraction with defaults.
  const bodyWithArgs: IRStatement[] = [
    {
      kind: "VarDecl", name: "arguments", declKind: "var" as const, strategy: DYNAMIC,
      init: { kind: "Identifier", name: "$genArgs", binding: "local", strategy: DYNAMIC },
    },
    ...rewrittenBody,
  ];

  return [
    // return $runtime_createLazyIterator(($yield, $genArgs) => { ... }, this, arguments)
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
      // Store the return value so the iterator can use it as the final {value: X, done: true}
      out.push({
        kind: "ExpressionStmt",
        expression: {
          kind: "Call", strategy: DYNAMIC, thisArg: null,
          callee: { kind: "Identifier", name: "$yield", binding: "local", strategy: DYNAMIC },
          args: [stmt.value, { kind: "Literal", value: true, strategy: DYNAMIC }],
        },
      });
    }
    // Just return — the body function exit signals completion to the iterator
    out.push({ kind: "Return", value: null });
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

