/**
 * Yield expression lowering.
 * `yield expr` → `$yield(expr)` where $yield is a collector function.
 */

import * as ts from "typescript";
import type { ExpressionLowerer } from "../lowerer";
import { DYNAMIC } from "../lowerer";

export const yieldExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isYieldExpression(node),
  lower: (node, ctx) => {
    const yieldNode = node as ts.YieldExpression;
    const value = yieldNode.expression
      ? ctx.lowerExpression(yieldNode.expression)
      : { kind: "Literal" as const, value: undefined, strategy: DYNAMIC };

    return {
      kind: "Call", strategy: DYNAMIC,
      callee: { kind: "Identifier", name: "$yield", binding: "local", strategy: DYNAMIC },
      thisArg: null,
      args: [value],
    };
  },
};
