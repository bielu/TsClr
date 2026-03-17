import * as ts from "typescript";
import type { IRStatement } from "../../ir/nodes";
import type { StatementLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";

export const functionDeclarationLowerer: StatementLowerer = {
  isMatch: (node) => ts.isFunctionDeclaration(node),
  lower: (node, ctx) => {
    const fn = node as ts.FunctionDeclaration;
    const name = fn.name?.text ?? "<anonymous>";
    let body = fn.body ? ctx.lowerStatements(fn.body.statements) : [];
    body = ctx.injectParamDestructuring(fn.parameters, body);
    return {
      kind: "FunctionDecl",
      name,
      params: ctx.lowerParams(fn.parameters),
      body,
      isArrow: false,
      isGenerator: !!fn.asteriskToken,
      isAsync: !!fn.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword),
      closureCaptures: [],
      strategy: DYNAMIC,
    };
  },
};
