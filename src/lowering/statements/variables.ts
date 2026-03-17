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
    const declKind = stmt.declarationList.flags & ts.NodeFlags.Let ? "let"
      : stmt.declarationList.flags & ts.NodeFlags.Const ? "const" : "var";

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

      stmts.push({
        kind: "VarDecl",
        name: decl.name.text,
        declKind,
        init: decl.initializer ? ctx.lowerExpression(decl.initializer) : null,
        strategy: ctx.getStrategy(decl.name),
      });
    }

    return { kind: "Block", body: stmts };
  },
};
