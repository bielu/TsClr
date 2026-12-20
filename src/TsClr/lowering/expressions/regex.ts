import * as ts from "../../syntax";
import type { ExpressionLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";

export const regexLiteralLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isRegularExpressionLiteral(node),
  lower: (node, ctx) => {
    const regex = node as ts.RegularExpressionLiteral;
    // regex.text is like "/pattern/flags" — parse it
    const text = regex.text;
    const lastSlash = text.lastIndexOf("/");
    const pattern = text.slice(1, lastSlash);
    const flags = text.slice(lastSlash + 1);
    return {
      kind: "New",
      callee: { kind: "Identifier", name: "$runtime_regex", binding: "global", strategy: DYNAMIC },
      args: [
        { kind: "Literal", value: pattern, strategy: DYNAMIC },
        { kind: "Literal", value: flags, strategy: DYNAMIC },
      ],
      strategy: DYNAMIC,
    };
  },
};
