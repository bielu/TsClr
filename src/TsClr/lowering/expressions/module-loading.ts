/**
 * Stand-ins for module loading that the compiler cannot do yet. Each leaves a
 * recognisable string in the output, so builds that rely on one can be reported.
 */

import * as ts from "../../syntax";
import type { IRExpression } from "../../ir/nodes";
import { DYNAMIC } from "../lowerer";
import type { ExpressionLowerer } from "../lowerer";

export const DYNAMIC_IMPORT_MESSAGE = "Dynamic import is not supported by compiled code";
export const PLACEHOLDER_MODULE_URL = "file:///tsclr-compiled-module";

const global = (name: string): IRExpression => ({ kind: "Identifier", name, binding: "global", strategy: DYNAMIC });
const text = (value: string): IRExpression => ({ kind: "Literal", value, strategy: DYNAMIC });

/** `import(x)` returns a rejected promise that names the module */
export const dynamicImportLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword,
  lower: (node, ctx) => {
    const specifier = ctx.lowerExpression((node as ts.CallExpression).arguments[0]);
    const message: IRExpression = {
      kind: "BinaryOp", op: "+", strategy: DYNAMIC, left: text(DYNAMIC_IMPORT_MESSAGE + ": "), right: specifier,
    };
    const promise = global("Promise");
    const rejected: IRExpression = {
      kind: "Call", strategy: DYNAMIC, thisArg: promise,
      callee: { kind: "PropertyAccess", object: promise, property: "reject", strategy: DYNAMIC },
      args: [{ kind: "New", callee: global("Error"), args: [message], strategy: DYNAMIC }],
    };
    // import("x") with a literal can be bound to a module of the compilation once the modules are linked; until then the rejection stands
    if (specifier.kind === "Literal" && typeof specifier.value === "string") {
      return { kind: "Call", callee: global("$dynamicImport"), thisArg: null, args: [specifier, rejected], strategy: DYNAMIC };
    }
    return rejected;
  },
};

/** `import.meta` has a placeholder `url`: compiled modules have no file of their own */
export const importMetaLowerer: ExpressionLowerer = {
  isMatch: (node) => ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword && node.name.text === "meta",
  lower: () => ({
    kind: "ObjectLiteral", strategy: DYNAMIC,
    properties: [{ key: "url", value: text(PLACEHOLDER_MODULE_URL), isComputed: false, isSpread: false }],
  }),
};
