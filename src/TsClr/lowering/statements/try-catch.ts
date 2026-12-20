/**
 * Try/catch/finally statement lowering.
 * Handles catch parameter scoping and let/const block scoping within try blocks.
 */

import { ANY_ERROR } from "../../emit/constants";
import * as ts from "../../syntax";
import type { IRStatement } from "../../ir/nodes";
import type { StatementLowerer } from "../lowerer";
import { renameRefsInStmt, collectBlockScopedNames } from "./block-scope-utils";

export const tryStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isTryStatement(node),
  lower: (node, ctx) => {
    const s = node as ts.TryStatement;
    const originalCatchParam = s.catchClause?.variableDeclaration?.name
      ? (s.catchClause.variableDeclaration.name as ts.Identifier).text : null;
    let catchBlock = s.catchClause ? ctx.lowerStatements(s.catchClause.block.statements) : null;
    let catchParam = originalCatchParam;

    // Rename catch parameter to avoid shadowing outer variables (block scoping)
    if (catchParam && catchBlock) {
      const uniqueName = ctx.tmpName("catch_" + catchParam);
      const renames = new Map<string, string>([[catchParam, uniqueName]]);
      for (const stmt of catchBlock) renameRefsInStmt(stmt, renames);
      catchParam = uniqueName;
    }

    let tryBlock = ctx.lowerStatements(s.tryBlock.statements);

    // Rename let/const declarations in try block to avoid leaking into catch/finally
    const blockScopedNames = collectBlockScopedNames(tryBlock);
    if (blockScopedNames.length > 0) {
      const renames = new Map<string, string>();
      for (const name of blockScopedNames) {
        renames.set(name, ctx.tmpName("try_" + name));
      }
      tryBlock = tryBlock.map(stmt => { if (stmt) renameRefsInStmt(stmt, renames); return stmt; });
      renameDeclNames(tryBlock, renames);
    }

    return {
      kind: "TryCatchFinally",
      tryBlock,
      catchParam,
      catchesAny: originalCatchParam === ANY_ERROR,
      catchBlock,
      finallyBlock: s.finallyBlock ? ctx.lowerStatements(s.finallyBlock.statements) : null,
    };
  },
};

function renameDeclNames(stmts: IRStatement[], renames: Map<string, string>): void {
  for (const stmt of stmts) {
    if (!stmt) continue;
    if (stmt.kind === "VarDecl" && renames.has(stmt.name)) {
      (stmt as any).name = renames.get(stmt.name)!;
    } else if (stmt.kind === "Block") {
      renameDeclNames(stmt.body, renames);
    }
  }
}
