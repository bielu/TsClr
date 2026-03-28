import * as ts from "typescript";
import type { IRStatement } from "../../ir/nodes";
import type { StatementLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";
import { lowerObjectDestructuring, lowerArrayDestructuring } from "../expressions/destructuring";

export const variableStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isVariableStatement(node),
  lower: (node, ctx) => {
    const stmt = node as ts.VariableStatement;
    const stmts: IRStatement[] = [];
    const flags = stmt.declarationList.flags;
    const declKind = flags & ts.NodeFlags.Using ? "const" as const
      : flags & ts.NodeFlags.Let ? "let" as const
      : flags & ts.NodeFlags.Const ? "const" as const : "var" as const;

    for (const decl of stmt.declarationList.declarations) {
      if (ts.isObjectBindingPattern(decl.name)) {
        lowerObjectDestructuring(decl.name, decl.initializer, declKind, stmts, ctx);
        continue;
      }
      if (ts.isArrayBindingPattern(decl.name)) {
        lowerArrayDestructuring(decl.name, decl.initializer, declKind, stmts, ctx);
        continue;
      }
      if (!ts.isIdentifier(decl.name)) continue;

      let init = decl.initializer ? ctx.lowerExpression(decl.initializer) : null;
      // Infer function name from variable name: const foo = function() {} → foo.name === "foo"
      if (init && init.kind === "Function" && !init.name) {
        init = { ...init, name: decl.name.text };
      }
      // Also infer for arrow functions
      if (init && init.kind === "Function" && init.isArrow && (init.name === null || init.name === "")) {
        init = { ...init, name: decl.name.text };
      }
      stmts.push({
        kind: "VarDecl",
        name: decl.name.text,
        declKind,
        init,
        strategy: ctx.getStrategy(decl.name),
      });
    }

    return { kind: "Block", body: stmts };
  },
};
