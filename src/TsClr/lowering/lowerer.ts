/**
 * Strategy interfaces for statement and expression lowering.
 * Each language feature implements one or both of these.
 */

import * as ts from "typescript";
import type { IRStatement, IRExpression, IRImport, IRExport, IRParam, EmissionStrategy } from "../ir/nodes";

export const DYNAMIC: EmissionStrategy = { mode: "dynamic", clrType: "class [TsClr.Runtime]TsClr.Runtime.JSValue" };

/**
 * Detect whether a function body's directive prologue contains a valid "use strict" directive.
 * Per ES spec §11.1.1, a Use Strict Directive is an ExpressionStatement consisting of a
 * StringLiteral that is exactly "use strict" with no escape sequences or line continuations.
 * The directive prologue is a maximal sequence of ExpressionStatements at the start of the body
 * where each expression is a string literal.
 */
export function hasStrictDirective(statements: ts.NodeArray<ts.Statement>): boolean {
  for (const stmt of statements) {
    if (!ts.isExpressionStatement(stmt) || !ts.isStringLiteral(stmt.expression)) {
      break; // End of directive prologue
    }
    // Check the raw source text - must be exactly 'use strict' or "use strict"
    // (no escape sequences, no line continuations)
    const rawText = stmt.expression.getText();
    if (rawText === "'use strict'" || rawText === '"use strict"') {
      return true;
    }
  }
  return false;
}

/**
 * Shared context passed to all lowerers — provides access to recursive lowering
 * and shared helpers (params, statements, temp names, etc.).
 */
export interface LoweringContext {
  lowerStatement(node: ts.Statement): IRStatement | null;
  lowerExpression(node: ts.Expression): IRExpression;
  lowerStatements(stmts: ts.NodeArray<ts.Statement>): IRStatement[];
  lowerParams(params: ts.NodeArray<ts.ParameterDeclaration>): IRParam[];
  injectParamDestructuring(params: ts.NodeArray<ts.ParameterDeclaration>, body: IRStatement[]): IRStatement[];
  tmpName(prefix: string): string;
  checker: ts.TypeChecker | null;
  /** Get the emission strategy for a TS AST node (uses TypeChecker) */
  getStrategy(node: ts.Node): EmissionStrategy;
  /** Whether the current context is strict mode */
  isStrictContext: boolean;
  /** Whether the current context is inside a generator function */
  isGeneratorContext: boolean;
  /** Statements to emit before the current expression (used by generator destructuring) */
  pendingStatements: IRStatement[];
}

/** Lowers a TypeScript statement AST node to IR */
export interface StatementLowerer {
  isMatch(node: ts.Statement): boolean;
  lower(node: ts.Statement, ctx: LoweringContext): IRStatement | null;
}

/** Lowers a TypeScript expression AST node to IR */
export interface ExpressionLowerer {
  isMatch(node: ts.Expression): boolean;
  lower(node: ts.Expression, ctx: LoweringContext): IRExpression;
}
