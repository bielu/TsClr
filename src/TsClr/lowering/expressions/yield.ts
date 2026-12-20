/**
 * Yield expression lowering.
 * `yield expr` → `$yield(expr)` where $yield is a collector function.
 * `yield* expr` → `$runtime_yieldDelegate($yield, expr)` which iterates and yields each value.
 */

import * as ts from "../../syntax";
import type { ExpressionLowerer } from "../lowerer";
import { DYNAMIC } from "../lowerer";

export const yieldExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isYieldExpression(node),
  lower: (node, ctx) => {
    const yieldNode = node as ts.YieldExpression;
    const value = yieldNode.expression
      ? ctx.lowerExpression(yieldNode.expression)
      : { kind: "Literal" as const, value: undefined, strategy: DYNAMIC };

    if (yieldNode.asteriskToken) {
      // yield* expr → $runtime_yieldDelegate($yield, expr)
      return {
        kind: "Call", strategy: DYNAMIC,
        callee: { kind: "Identifier", name: "$runtime_yieldDelegate", binding: "global", strategy: DYNAMIC },
        thisArg: null,
        args: [
          { kind: "Identifier", name: "$yield", binding: "local", strategy: DYNAMIC },
          value,
        ],
      };
    }

    return {
      kind: "Call", strategy: DYNAMIC,
      callee: { kind: "Identifier", name: "$yield", binding: "local", strategy: DYNAMIC },
      thisArg: null,
      args: [value],
    };
  },
};
