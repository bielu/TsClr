/**
 * Await expression lowering.
 *
 * `await expr` desugars to a runtime helper call that synchronously
 * unwraps a Promise value. For already-resolved promises, this just
 * returns the value. For non-Promise values, returns them as-is.
 */

import * as ts from "../../syntax";
import type { IRExpression } from "../../ir/nodes";
import type { ExpressionLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";

export const awaitExpressionLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isAwaitExpression(node),
  lower: (node, ctx) => {
    const awaitNode = node as ts.AwaitExpression;
    // Desugar: await expr → $runtime_awaitSync(expr)
    // The runtime helper unwraps a synchronous Promise or returns the value as-is
    return {
      kind: "Call", strategy: DYNAMIC,
      callee: { kind: "Identifier", name: "$runtime_awaitSync", binding: "global", strategy: DYNAMIC },
      thisArg: null,
      args: [ctx.lowerExpression(awaitNode.expression)],
    };
  },
};
