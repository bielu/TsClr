import * as ts from "typescript";
import type { IRStatement, IRExpression } from "../../ir/nodes";
import type { StatementLowerer, LoweringContext } from "../lowerer";
import { DYNAMIC } from "../lowerer";
import { lowerObjectDestructuringFromIdent } from "../expressions/destructuring";
import { lowerArrayDestructuringFromIdent } from "../expressions/destructuring";

export const ifStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isIfStatement(node),
  lower: (node, ctx) => {
    const s = node as ts.IfStatement;
    return {
      kind: "If",
      condition: ctx.lowerExpression(s.expression),
      then: ctx.lowerStatement(s.thenStatement)!,
      else_: s.elseStatement ? ctx.lowerStatement(s.elseStatement) : null,
    };
  },
};

export const whileStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isWhileStatement(node),
  lower: (node, ctx) => {
    const s = node as ts.WhileStatement;
    return { kind: "While", condition: ctx.lowerExpression(s.expression), body: ctx.lowerStatement(s.statement)! };
  },
};

export const doWhileStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isDoStatement(node),
  lower: (node, ctx) => {
    const s = node as ts.DoStatement;
    return { kind: "DoWhile", condition: ctx.lowerExpression(s.expression), body: ctx.lowerStatement(s.statement)! };
  },
};

export const forStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isForStatement(node),
  lower: (node, ctx) => {
    const s = node as ts.ForStatement;
    let init: IRStatement | null = null;
    if (s.initializer) {
      if (ts.isVariableDeclarationList(s.initializer)) {
        const fake = ts.factory.createVariableStatement(undefined, s.initializer);
        init = ctx.lowerStatement(fake as ts.VariableStatement);
      } else {
        init = { kind: "ExpressionStmt", expression: ctx.lowerExpression(s.initializer) };
      }
    }
    return {
      kind: "For", init,
      condition: s.condition ? ctx.lowerExpression(s.condition) : null,
      update: s.incrementor ? ctx.lowerExpression(s.incrementor) : null,
      body: ctx.lowerStatement(s.statement)!,
    };
  },
};

export const forOfStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isForOfStatement(node),
  lower: (node, ctx) => {
    const s = node as ts.ForOfStatement;

    if (ts.isVariableDeclarationList(s.initializer)) {
      const decl = s.initializer.declarations[0];
      const declKind = s.initializer.flags & ts.NodeFlags.Let ? "let"
        : s.initializer.flags & ts.NodeFlags.Const ? "const" : "var";

      // Handle destructuring patterns in for-of: for (const [a, b] of ...) or for (const {a, b} of ...)
      if (ts.isArrayBindingPattern(decl.name) || ts.isObjectBindingPattern(decl.name)) {
        const tmpVar = ctx.tmpName("forof_item");
        const body = ctx.lowerStatement(s.statement)!;

        // Build destructuring statements from the temp variable
        const destructStmts: IRStatement[] = [];
        if (ts.isArrayBindingPattern(decl.name)) {
          lowerArrayDestructuringFromIdent(decl.name, tmpVar, declKind, destructStmts, ctx);
        } else {
          lowerObjectDestructuringFromIdent(decl.name, tmpVar, declKind, destructStmts, ctx);
        }

        // Wrap: { destructure from tmpVar; original body }
        const wrappedBody: IRStatement = {
          kind: "Block",
          body: [...destructStmts, body],
        };

        return {
          kind: "ForOf", variable: tmpVar,
          iterable: ctx.lowerExpression(s.expression),
          body: wrappedBody,
        };
      }

      // Simple identifier case
      if (ts.isIdentifier(decl.name)) {
        return {
          kind: "ForOf", variable: decl.name.text,
          iterable: ctx.lowerExpression(s.expression),
          body: ctx.lowerStatement(s.statement)!,
        };
      }
    }

    return {
      kind: "ForOf", variable: "<forof>",
      iterable: ctx.lowerExpression(s.expression),
      body: ctx.lowerStatement(s.statement)!,
    };
  },
};

export const switchStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isSwitchStatement(node),
  lower: (node, ctx) => {
    const s = node as ts.SwitchStatement;
    const discriminant = ctx.lowerExpression(s.expression);
    const tmpName = ctx.tmpName("switch");
    const stmts: IRStatement[] = [];

    stmts.push({ kind: "VarDecl", name: tmpName, declKind: "const", init: discriminant, strategy: DYNAMIC });

    let defaultBody: IRStatement[] | null = null;
    const cases: { test: IRExpression | null; body: IRStatement[] }[] = [];

    for (const clause of s.caseBlock.clauses) {
      const body = ctx.lowerStatements(clause.statements).filter((s): s is IRStatement => s !== null);
      if (ts.isDefaultClause(clause)) {
        defaultBody = body;
      } else {
        cases.push({ test: ctx.lowerExpression(clause.expression), body });
      }
    }

    let current: IRStatement | null = defaultBody ? { kind: "Block" as const, body: defaultBody } : null;

    for (let i = cases.length - 1; i >= 0; i--) {
      const c = cases[i];
      current = {
        kind: "If" as const,
        condition: {
          kind: "BinaryOp" as const, op: "===", strategy: DYNAMIC,
          left: { kind: "Identifier" as const, name: tmpName, binding: "local" as const, strategy: DYNAMIC },
          right: c.test!,
        },
        then: { kind: "Block" as const, body: c.body },
        else_: current,
      };
    }

    if (current) stmts.push(current);
    return { kind: "Block", body: stmts };
  },
};

export const forInStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isForInStatement(node),
  lower: (node, ctx) => {
    const s = node as ts.ForInStatement;
    let varName = "<forin>";
    let declKind: "let" | "const" | "var" = "const";
    if (ts.isVariableDeclarationList(s.initializer)) {
      const decl = s.initializer.declarations[0];
      if (ts.isIdentifier(decl.name)) varName = decl.name.text;
      declKind = s.initializer.flags & ts.NodeFlags.Let ? "let"
        : s.initializer.flags & ts.NodeFlags.Const ? "const" : "var";
    }

    const keysTmp = ctx.tmpName("keys");
    const iTmp = ctx.tmpName("fi");
    const objExpr = ctx.lowerExpression(s.expression);
    const body = ctx.lowerStatement(s.statement);

    return {
      kind: "Block",
      body: [
        {
          kind: "VarDecl", name: keysTmp, declKind: "const", strategy: DYNAMIC,
          init: {
            kind: "Call", strategy: DYNAMIC, thisArg: null,
            callee: { kind: "Identifier", name: "$runtime_keys", binding: "global", strategy: DYNAMIC },
            args: [objExpr],
          },
        },
        {
          kind: "For",
          init: { kind: "VarDecl", name: iTmp, declKind: "let", strategy: DYNAMIC, init: { kind: "Literal", value: 0, strategy: DYNAMIC } },
          condition: {
            kind: "BinaryOp", op: "<", strategy: DYNAMIC,
            left: { kind: "Identifier", name: iTmp, binding: "local", strategy: DYNAMIC },
            right: { kind: "PropertyAccess", property: "length", strategy: DYNAMIC, object: { kind: "Identifier", name: keysTmp, binding: "local", strategy: DYNAMIC } },
          },
          update: { kind: "UpdateOp", op: "++", prefix: true, operand: { kind: "Identifier", name: iTmp, binding: "local", strategy: DYNAMIC }, strategy: DYNAMIC },
          body: {
            kind: "Block",
            body: [
              {
                kind: "VarDecl", name: varName, declKind, strategy: DYNAMIC,
                init: { kind: "ElementAccess", strategy: DYNAMIC, object: { kind: "Identifier", name: keysTmp, binding: "local", strategy: DYNAMIC }, index: { kind: "Identifier", name: iTmp, binding: "local", strategy: DYNAMIC } },
              },
              ...(body ? [body] : []),
            ],
          },
        },
      ],
    };
  },
};

export const blockStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isBlock(node),
  lower: (node, ctx) => {
    const block = node as ts.Block;
    return lowerBlockWithUsing(block.statements, ctx);
  },
};

/** Lower a block of statements, handling `using` declarations by wrapping in try/finally */
function lowerBlockWithUsing(statements: ts.NodeArray<ts.Statement> | readonly ts.Statement[], ctx: LoweringContext): IRStatement {
  // Find the first `using` declaration
  let usingIndex = -1;
  for (let i = 0; i < statements.length; i++) {
    const stmt = statements[i];
    if (ts.isVariableStatement(stmt) && (stmt.declarationList.flags & ts.NodeFlags.Using)) {
      usingIndex = i;
      break;
    }
  }

  if (usingIndex === -1) {
    // No using declarations - lower normally
    const body: IRStatement[] = [];
    for (const s of statements) {
      const ir = ctx.lowerStatement(s);
      if (ir) body.push(ir);
    }
    return { kind: "Block", body };
  }

  // Found a using declaration at usingIndex
  const stmts: IRStatement[] = [];

  // Lower statements before the using decl
  for (let i = 0; i < usingIndex; i++) {
    const ir = ctx.lowerStatement(statements[i]);
    if (ir) stmts.push(ir);
  }

  // Lower the using declaration as a const
  const usingStmt = statements[usingIndex] as ts.VariableStatement;
  const usingNames: string[] = [];
  for (const decl of usingStmt.declarationList.declarations) {
    if (ts.isIdentifier(decl.name)) {
      const name = decl.name.text;
      usingNames.push(name);
      stmts.push({
        kind: "VarDecl", name, declKind: "const", strategy: DYNAMIC,
        init: decl.initializer ? ctx.lowerExpression(decl.initializer) : null,
      });
    }
  }

  // Remaining statements go into try block, recursively handling more using decls
  const remaining = statements.slice(usingIndex + 1);
  const tryBody = lowerBlockWithUsing(remaining as unknown as ts.NodeArray<ts.Statement>, ctx);

  // Build finally block: call [Symbol.dispose]() on each using variable (in reverse order)
  const finallyStmts: IRStatement[] = [];
  for (let i = usingNames.length - 1; i >= 0; i--) {
    finallyStmts.push({
      kind: "ExpressionStmt",
      expression: {
        kind: "Call", strategy: DYNAMIC,
        thisArg: { kind: "Identifier", name: usingNames[i], binding: "local", strategy: DYNAMIC },
        callee: {
          kind: "ElementAccess", strategy: DYNAMIC,
          object: { kind: "Identifier", name: usingNames[i], binding: "local", strategy: DYNAMIC },
          index: {
            kind: "PropertyAccess", strategy: DYNAMIC,
            object: { kind: "Identifier", name: "Symbol", binding: "global", strategy: DYNAMIC },
            property: "dispose",
          },
        },
        args: [],
      },
    });
  }

  stmts.push({
    kind: "TryCatchFinally",
    tryBlock: tryBody.kind === "Block" ? (tryBody as any).body : [tryBody],
    catchParam: null,
    catchBlock: null,
    finallyBlock: finallyStmts,
  });

  return { kind: "Block", body: stmts };
}

export const returnStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isReturnStatement(node),
  lower: (node, ctx) => {
    const s = node as ts.ReturnStatement;
    return { kind: "Return", value: s.expression ? ctx.lowerExpression(s.expression) : null };
  },
};

export const throwStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isThrowStatement(node),
  lower: (node, ctx) => {
    return { kind: "Throw", value: ctx.lowerExpression((node as ts.ThrowStatement).expression!) };
  },
};

export const tryStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isTryStatement(node),
  lower: (node, ctx) => {
    const s = node as ts.TryStatement;
    return {
      kind: "TryCatchFinally",
      tryBlock: ctx.lowerStatements(s.tryBlock.statements),
      catchParam: s.catchClause?.variableDeclaration?.name
        ? (s.catchClause.variableDeclaration.name as ts.Identifier).text : null,
      catchBlock: s.catchClause ? ctx.lowerStatements(s.catchClause.block.statements) : null,
      finallyBlock: s.finallyBlock ? ctx.lowerStatements(s.finallyBlock.statements) : null,
    };
  },
};

export const expressionStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isExpressionStatement(node),
  lower: (node, ctx) => {
    const expr = (node as ts.ExpressionStatement).expression;

    // Destructuring assignment: [a, b] = [b, a]
    if (ts.isBinaryExpression(expr)
        && expr.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isArrayLiteralExpression(expr.left)) {
      const stmts: IRStatement[] = [];
      const tmp = ctx.tmpName("da");
      stmts.push({
        kind: "VarDecl", name: tmp, declKind: "const", strategy: DYNAMIC,
        init: ctx.lowerExpression(expr.right),
      });
      const elements = expr.left.elements;
      for (let i = 0; i < elements.length; i++) {
        const el = elements[i];
        if (ts.isOmittedExpression(el)) continue;
        stmts.push({
          kind: "ExpressionStmt",
          expression: {
            kind: "Assignment", op: "=", strategy: DYNAMIC,
            target: ctx.lowerExpression(el),
            value: {
              kind: "ElementAccess", strategy: DYNAMIC,
              object: { kind: "Identifier", name: tmp, binding: "local", strategy: DYNAMIC },
              index: { kind: "Literal", value: i, strategy: DYNAMIC },
            },
          },
        });
      }
      return { kind: "Block", body: stmts };
    }

    return { kind: "ExpressionStmt", expression: ctx.lowerExpression(expr) };
  },
};

export const labeledStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isLabeledStatement(node),
  lower: (node, ctx) => {
    const s = node as ts.LabeledStatement;
    const label = s.label.text;
    const inner = ctx.lowerStatement(s.statement);
    if (inner && (inner.kind === "For" || inner.kind === "ForOf" || inner.kind === "While" || inner.kind === "DoWhile")) {
      (inner as any).label = label;
    }
    return inner;
  },
};

export const breakStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isBreakStatement(node),
  lower: (node) => ({ kind: "Break", label: (node as ts.BreakStatement).label?.text ?? null }),
};

export const continueStatementLowerer: StatementLowerer = {
  isMatch: (node) => ts.isContinueStatement(node),
  lower: (node) => ({ kind: "Continue", label: (node as ts.ContinueStatement).label?.text ?? null }),
};
