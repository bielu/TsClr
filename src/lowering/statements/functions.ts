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
function wrapGeneratorBody(body: IRStatement[]): IRStatement[] {
  return [
    // const $collector = $runtime_createYieldCollector()
    // The runtime returns [collector, yieldFn] — we destructure via two calls
    {
      kind: "VarDecl", name: "$collector", declKind: "const" as const, strategy: DYNAMIC,
      init: {
        kind: "Call", strategy: DYNAMIC, thisArg: null,
        callee: { kind: "Identifier", name: "$runtime_createYieldCollector", binding: "global", strategy: DYNAMIC },
        args: [],
      },
    },
    // $yield is extracted from the result (it's the second element)
    {
      kind: "VarDecl", name: "$yield", declKind: "const" as const, strategy: DYNAMIC,
      init: {
        kind: "Call", strategy: DYNAMIC, thisArg: null,
        callee: { kind: "Identifier", name: "$runtime_getYieldFn", binding: "global", strategy: DYNAMIC },
        args: [{ kind: "Identifier", name: "$collector", binding: "local", strategy: DYNAMIC }],
      },
    },
    // Execute the original body (yield expressions are now $yield() calls)
    ...body,
    // Return the iterator created from collected values
    {
      kind: "Return",
      value: {
        kind: "Call", strategy: DYNAMIC, thisArg: null,
        callee: { kind: "Identifier", name: "$runtime_createIterator", binding: "global", strategy: DYNAMIC },
        args: [{ kind: "Identifier", name: "$collector", binding: "local", strategy: DYNAMIC }],
      },
    },
  ];
}

