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
          isAwait: !!s.awaitModifier,
        };
      }

      // Simple identifier case
      if (ts.isIdentifier(decl.name)) {
        return {
          kind: "ForOf", variable: decl.name.text,
          iterable: ctx.lowerExpression(s.expression),
          body: ctx.lowerStatement(s.statement)!,
          isAwait: !!s.awaitModifier,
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

    // Build raw case list preserving fall-through info
    const rawCases: { test: IRExpression | null; body: IRStatement[]; hasBreak: boolean }[] = [];

    for (const clause of s.caseBlock.clauses) {
      const allStmts = ctx.lowerStatements(clause.statements)
        .filter((s): s is IRStatement => s !== null);
      const hasBreak = allStmts.some(s => s.kind === "Break");
      const body = allStmts.filter(s => s.kind !== "Break");
      rawCases.push({
        test: ts.isDefaultClause(clause) ? null : ctx.lowerExpression(clause.expression),
        body,
        hasBreak,
      });
    }

    // Build effective bodies with fall-through support.
    // Work backwards: if a case has no break, its effective body = own body + next case's effective body.
    // tailBody always holds the current case's effective body, because the previous case may fall through.
    const effectiveBodies: IRStatement[][] = new Array(rawCases.length);
    let tailBody: IRStatement[] = [];
    for (let i = rawCases.length - 1; i >= 0; i--) {
      if (rawCases[i].hasBreak) {
        effectiveBodies[i] = [...rawCases[i].body];
      } else {
        effectiveBodies[i] = [...rawCases[i].body, ...tailBody];
      }
      tailBody = effectiveBodies[i];
    }

    // Separate cases and default
    let defaultBody: IRStatement[] | null = null;
    const cases: { test: IRExpression; body: IRStatement[] }[] = [];
    for (let i = 0; i < rawCases.length; i++) {
      if (rawCases[i].test === null) {
        defaultBody = effectiveBodies[i];
      } else {
        cases.push({ test: rawCases[i].test!, body: effectiveBodies[i] });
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
          right: c.test,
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
    const result = lowerBlockWithUsing(block.statements, ctx);
    // Mark let/const VarDecls inside bare blocks as block-scoped
    markBlockScoped(result);
    return result;
  },
};

let blockScopeCounter = 0;

/**
 * Rename let/const VarDecls inside bare blocks to unique names,
 * and update all Identifier references within the block to match.
 * This prevents block-scoped variables from leaking to outer scopes.
 */
function markBlockScoped(stmt: IRStatement): void {
  if (stmt.kind !== "Block") return;
  const scopeId = blockScopeCounter++;
  const renames = new Map<string, string>();

  // Collect let/const declarations in this block
  for (const s of stmt.body) {
    collectBlockScopedDecls(s, scopeId, renames);
  }

  // Rename all references within the block
  if (renames.size > 0) {
    for (const s of stmt.body) {
      renameRefsInStmt(s, renames);
    }
  }
}

function collectBlockScopedDecls(stmt: IRStatement, scopeId: number, renames: Map<string, string>): void {
  if (stmt.kind === "VarDecl" && (stmt.declKind === "let" || stmt.declKind === "const")) {
    const newName = `${stmt.name}$b${scopeId}`;
    renames.set(stmt.name, newName);
    stmt.name = newName;
    stmt.blockScoped = true;
  } else if (stmt.kind === "Block") {
    // Only rename direct children's vars, not nested blocks (they get their own scope)
    for (const s of stmt.body) {
      if (s.kind === "VarDecl" && (s.declKind === "let" || s.declKind === "const")) {
        const newName = `${s.name}$b${scopeId}`;
        renames.set(s.name, newName);
        s.name = newName;
        s.blockScoped = true;
      }
    }
  }
}

function renameRefsInStmt(stmt: IRStatement, renames: Map<string, string>): void {
  switch (stmt.kind) {
    case "ExpressionStmt": renameRefsInExpr(stmt.expression, renames); break;
    case "Return": if (stmt.value) renameRefsInExpr(stmt.value, renames); break;
    case "VarDecl": if (stmt.init) renameRefsInExpr(stmt.init, renames); break;
    case "Block": for (const s of stmt.body) renameRefsInStmt(s, renames); break;
    case "If":
      renameRefsInExpr(stmt.condition, renames);
      renameRefsInStmt(stmt.then, renames);
      if (stmt.else_) renameRefsInStmt(stmt.else_, renames);
      break;
    case "While": case "DoWhile":
      renameRefsInExpr(stmt.condition, renames);
      renameRefsInStmt(stmt.body, renames);
      break;
    case "For":
      if (stmt.init) renameRefsInStmt(stmt.init, renames);
      if (stmt.condition) renameRefsInExpr(stmt.condition, renames);
      if (stmt.update) renameRefsInExpr(stmt.update, renames);
      renameRefsInStmt(stmt.body, renames);
      break;
    case "ForOf":
      renameRefsInExpr(stmt.iterable, renames);
      renameRefsInStmt(stmt.body, renames);
      break;
    case "Throw": renameRefsInExpr(stmt.value, renames); break;
    case "TryCatchFinally":
      for (const s of stmt.tryBlock) renameRefsInStmt(s, renames);
      if (stmt.catchBlock) for (const s of stmt.catchBlock) renameRefsInStmt(s, renames);
      if (stmt.finallyBlock) for (const s of stmt.finallyBlock) renameRefsInStmt(s, renames);
      break;
  }
}

function renameRefsInExpr(expr: any, renames: Map<string, string>): void {
  if (!expr) return;
  if (expr.kind === "Identifier" && renames.has(expr.name)) {
    expr.name = renames.get(expr.name)!;
    return;
  }
  // Recurse into sub-expressions
  for (const key of Object.keys(expr)) {
    const val = expr[key];
    if (val && typeof val === "object" && val.kind) {
      renameRefsInExpr(val, renames);
    }
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item === "object") {
          if (item.kind) renameRefsInExpr(item, renames);
          if (item.value && typeof item.value === "object" && item.value.kind) renameRefsInExpr(item.value, renames);
          if (item.key && typeof item.key === "object" && item.key.kind) renameRefsInExpr(item.key, renames);
        }
      }
    }
  }
}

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

/** Collect let/const variable names from a block of statements (including nested Blocks) */
function collectBlockScopedNames(stmts: IRStatement[]): string[] {
  const names: string[] = [];
  function walk(list: IRStatement[]) {
    for (const stmt of list) {
      if (!stmt) continue;
      if (stmt.kind === "VarDecl" && (stmt.declKind === "let" || stmt.declKind === "const")) {
        names.push(stmt.name);
      } else if (stmt.kind === "Block") {
        walk(stmt.body);
      }
    }
  }
  walk(stmts);
  return names;
}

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

    // Rename let/const declarations in try block to avoid leaking into catch/finally (block scoping)
    const blockScopedNames = collectBlockScopedNames(tryBlock);
    if (blockScopedNames.length > 0) {
      const renames = new Map<string, string>();
      for (const name of blockScopedNames) {
        renames.set(name, ctx.tmpName("try_" + name));
      }
      tryBlock = tryBlock.map(stmt => { if (stmt) renameRefsInStmt(stmt, renames); return stmt; });
      // Also rename the VarDecl names themselves (recursing into Blocks)
      function renameDeclNames(stmts: IRStatement[]) {
        for (const stmt of stmts) {
          if (!stmt) continue;
          if (stmt.kind === "VarDecl" && renames.has(stmt.name)) {
            (stmt as any).name = renames.get(stmt.name)!;
          } else if (stmt.kind === "Block") {
            renameDeclNames(stmt.body);
          }
        }
      }
      renameDeclNames(tryBlock);
    }

    return {
      kind: "TryCatchFinally",
      tryBlock,
      catchParam,
      catchBlock,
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

        const elemAccess: IRExpression = {
          kind: "ElementAccess", strategy: DYNAMIC,
          object: { kind: "Identifier", name: tmp, binding: "local", strategy: DYNAMIC },
          index: { kind: "Literal", value: i, strategy: DYNAMIC },
        };

        if (ts.isSpreadElement(el)) {
          // ...rest = $tmp.slice(i)
          stmts.push({
            kind: "ExpressionStmt",
            expression: {
              kind: "Assignment", op: "=", strategy: DYNAMIC,
              target: ctx.lowerExpression(el.expression),
              value: {
                kind: "Call", strategy: DYNAMIC, thisArg: null,
                callee: { kind: "PropertyAccess", object: { kind: "Identifier", name: tmp, binding: "local", strategy: DYNAMIC }, property: "slice", strategy: DYNAMIC },
                args: [{ kind: "Literal", value: i, strategy: DYNAMIC }],
              },
            },
          });
        } else if (ts.isBinaryExpression(el) && el.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
          // x = defaultVal → x = ($tmp[i] === undefined ? defaultVal : $tmp[i])
          const target = ctx.lowerExpression(el.left);
          const defaultVal = ctx.lowerExpression(el.right);
          stmts.push({
            kind: "ExpressionStmt",
            expression: {
              kind: "Assignment", op: "=", strategy: DYNAMIC, target,
              value: {
                kind: "Conditional", strategy: DYNAMIC,
                condition: { kind: "BinaryOp", op: "===", strategy: DYNAMIC, left: elemAccess, right: { kind: "Literal", value: undefined, strategy: DYNAMIC } },
                consequent: defaultVal,
                alternate: { ...elemAccess },
              },
            },
          });
        } else if (ts.isArrayLiteralExpression(el)) {
          // Nested array destructuring: [[a, b]] = [[1, 2]]
          const nestedTmp = ctx.tmpName("nda");
          stmts.push({ kind: "VarDecl", name: nestedTmp, declKind: "const" as const, strategy: DYNAMIC, init: elemAccess });
          for (let j = 0; j < el.elements.length; j++) {
            const nestedEl = el.elements[j];
            if (ts.isOmittedExpression(nestedEl)) continue;
            const nestedAccess: IRExpression = {
              kind: "ElementAccess", strategy: DYNAMIC,
              object: { kind: "Identifier", name: nestedTmp, binding: "local", strategy: DYNAMIC },
              index: { kind: "Literal", value: j, strategy: DYNAMIC },
            };
            stmts.push({
              kind: "ExpressionStmt",
              expression: {
                kind: "Assignment", op: "=", strategy: DYNAMIC,
                target: ctx.lowerExpression(nestedEl),
                value: nestedAccess,
              },
            });
          }
        } else {
          stmts.push({
            kind: "ExpressionStmt",
            expression: {
              kind: "Assignment", op: "=", strategy: DYNAMIC,
              target: ctx.lowerExpression(el),
              value: elemAccess,
            },
          });
        }
      }
      return { kind: "Block", body: stmts };
    }

    // Object destructuring assignment: ({x, y} = obj)
    if (ts.isBinaryExpression(expr)
        && expr.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isObjectLiteralExpression(expr.left)) {
      const stmts: IRStatement[] = [];
      const tmp = ctx.tmpName("do");
      stmts.push({
        kind: "VarDecl", name: tmp, declKind: "const", strategy: DYNAMIC,
        init: ctx.lowerExpression(expr.right),
      });
      for (const prop of expr.left.properties) {
        if (ts.isShorthandPropertyAssignment(prop)) {
          const name = prop.name.getText();
          const propAccess: IRExpression = { kind: "PropertyAccess", object: { kind: "Identifier", name: tmp, binding: "local", strategy: DYNAMIC }, property: name, strategy: DYNAMIC };
          const target: IRExpression = { kind: "Identifier", name, binding: "local", strategy: DYNAMIC };
          if (prop.objectAssignmentInitializer) {
            const defaultVal = ctx.lowerExpression(prop.objectAssignmentInitializer);
            stmts.push({ kind: "ExpressionStmt", expression: { kind: "Assignment", op: "=", strategy: DYNAMIC, target,
              value: { kind: "Conditional", strategy: DYNAMIC,
                condition: { kind: "BinaryOp", op: "===", strategy: DYNAMIC, left: propAccess, right: { kind: "Literal", value: undefined, strategy: DYNAMIC } },
                consequent: defaultVal, alternate: { ...propAccess } } } });
          } else {
            stmts.push({ kind: "ExpressionStmt", expression: { kind: "Assignment", op: "=", strategy: DYNAMIC, target, value: propAccess } });
          }
        } else if (ts.isPropertyAssignment(prop)) {
          const key = prop.name.getText();
          const propAccess: IRExpression = { kind: "PropertyAccess", object: { kind: "Identifier", name: tmp, binding: "local", strategy: DYNAMIC }, property: key, strategy: DYNAMIC };
          const target = ctx.lowerExpression(prop.initializer);
          stmts.push({ kind: "ExpressionStmt", expression: { kind: "Assignment", op: "=", strategy: DYNAMIC, target, value: propAccess } });
        }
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
    } else if (inner) {
      // For non-loop labeled statements (blocks, if, etc.), attach the label
      // so the emitter can create a break target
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
