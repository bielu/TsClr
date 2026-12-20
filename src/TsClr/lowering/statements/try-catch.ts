/**
 * Try/catch/finally statement lowering.
 * Handles catch parameter scoping and let/const block scoping within try blocks.
 */

import { ANY_ERROR } from "../../emit/constants";
import * as ts from "../../syntax";
import type { IRStatement } from "../../ir/nodes";
import type { StatementLowerer } from "../lowerer";
import { lowerArrayDestructuringFromIdent, lowerObjectDestructuringFromIdent } from "../expressions/destructuring";
import { renameLocals, separateBlock } from "../scopes";

export const tryStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isTryStatement(node),
  lower: (node, ctx) => {
    const s = node as ts.TryStatement;
    const caught = s.catchClause?.variableDeclaration?.name;
    const isPattern = !!caught && !ts.isIdentifier(caught);
    const originalCatchParam = !caught ? null : isPattern ? ctx.tmpName("caught") : caught.text;
    // Each of the three blocks has variables of its own
    const block = (kind: string, statements: ts.Block | undefined): IRStatement[] | null => {
      if (!statements) return null;
      const lowered = ctx.lowerStatements(statements.statements);
      if (kind === "catch" && isPattern) {
        const parts: IRStatement[] = [];
        if (ts.isObjectBindingPattern(caught)) lowerObjectDestructuringFromIdent(caught, originalCatchParam!, "let", parts, ctx);
        else lowerArrayDestructuringFromIdent(caught as ts.ArrayBindingPattern, originalCatchParam!, "let", parts, ctx);
        lowered.unshift(...parts);
      }
      separateBlock(lowered, name => ctx.tmpName(kind + "_" + name));
      return lowered;
    };
    const catchBlock = block("catch", s.catchClause?.block);
    let catchParam = originalCatchParam;
    if (catchParam && catchBlock) {
      catchParam = ctx.tmpName("catch_" + catchParam);
      renameLocals(catchBlock, new Map([[originalCatchParam!, catchParam]]));
    }

    return {
      kind: "TryCatchFinally",
      tryBlock: block("try", s.tryBlock)!,
      catchParam,
      catchesAny: originalCatchParam === ANY_ERROR,
      catchBlock,
      finallyBlock: block("finally", s.finallyBlock),
    };
  },
};
