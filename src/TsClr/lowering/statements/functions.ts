import * as ts from "../../syntax";
import type { IRStatement } from "../../ir/nodes";
import type { StatementLowerer } from "../lowerer";
import { DYNAMIC, hasStrictDirective } from "../lowerer";
import { wrapFunctionBody } from "../async-helpers";

export const functionDeclarationLowerer: StatementLowerer = {
  isMatch: (node) => ts.isFunctionDeclaration(node),
  lower: (node, ctx) => {
    const fn = node as ts.FunctionDeclaration;
    const name = fn.name?.text
      ?? (fn.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword) ? "$default_export" : "<anonymous>");
    const isAsync = !!fn.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword);
    const isGenerator = !!fn.asteriskToken;

    const block = ts.bodyOf(fn);

    // Detect strict mode BEFORE lowering body so inner functions inherit it
    const hasOwnStrict = block ? hasStrictDirective(block.statements) : false;
    const isStrict = ctx.isStrictContext || hasOwnStrict;

    // Temporarily set strict/generator context for body lowering
    const prevStrict = ctx.isStrictContext;
    const prevGenerator = ctx.isGeneratorContext;
    if (isStrict) ctx.isStrictContext = true;
    ctx.isGeneratorContext = isGenerator; // Reset for non-generators

    let body = block ? ctx.lowerStatements(block.statements) : [];

    ctx.isStrictContext = prevStrict;
    ctx.isGeneratorContext = prevGenerator;

    body = wrapFunctionBody(body, fn.parameters, ctx, { isAsync, isGenerator });

    return {
      kind: "FunctionDecl", name,
      params: ctx.lowerParams(fn.parameters), body,
      isArrow: false, isGenerator, isAsync, isStrict,
      closureCaptures: [], strategy: DYNAMIC,
    };
  },
};

