import * as ts from "../../syntax";
import type { IRExpression, IRStatement } from "../../ir/nodes";
import type { StatementLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";
import { replaceIdentifier } from "../../emit/super-rewriter";
import { lowerObjectDestructuring, lowerArrayDestructuring } from "../expressions/destructuring";

/**
 * Infer class expression name from variable/binding name.
 * Class expressions produce an IIFE wrapping a ClassDecl.
 * If the ClassDecl has name "$ClassExpr", rename it to the inferred name.
 */
export function inferClassExpressionName(expr: IRExpression, name: string): void {
  // Pattern: Call(Function(name: "$ClassExpr", body: [ClassDecl(name: "$ClassExpr"), ...]))
  if (expr.kind !== "Call") return;
  const callee = (expr as any).callee;
  if (!callee || callee.kind !== "Function") return;
  const body = callee.body as IRStatement[] | undefined;
  if (!body) return;
  for (const stmt of body) {
    if (stmt.kind === "ClassDecl" && stmt.name === "$ClassExpr") {
      // Don't rename if the class has a static 'name' property/method
      const hasStaticName = ((stmt as any).staticMethods ?? []).some((m: any) => m.name === "name")
        || ((stmt as any).staticProperties ?? []).some((p: any) => p.name === "name");
      if (hasStaticName) break;
      (stmt as any).name = name;
      stmt.staticProperties = stmt.staticProperties.map(p => p.init ? { ...p, init: replaceIdentifier(p.init, "$ClassExpr", name) } : p); // what `this` became
      // Also rename the return value identifier
      for (const s of body) {
        if (s.kind === "Return" && (s as any).value?.kind === "Identifier" && (s as any).value.name === "$ClassExpr") {
          (s as any).value.name = name;
        }
      }
      // Rename the IIFE function name
      if (callee.name === "$ClassExpr") callee.name = name;
      break;
    }
  }
}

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
      // Infer class expression name from variable name
      if (init) inferClassExpressionName(init, decl.name.text);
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
