import * as ts from "../../syntax";
import type { ExpressionLowerer } from "../lowerer";
import { DYNAMIC } from "../lowerer";

export const bigintLiteralLowerer: ExpressionLowerer = {
  isMatch: (node) => node.kind === ts.SyntaxKind.BigIntLiteral,
  lower: (node) => {
    const text = (node as any).text as string;
    // BigInt literal text includes the trailing 'n' — e.g., "42n"
    return {
      kind: "Literal",
      value: text, // Store as string — the emitter handles it
      strategy: DYNAMIC,
      // Tag to distinguish from regular string literals
      __bigint: true,
    } as any;
  },
};
