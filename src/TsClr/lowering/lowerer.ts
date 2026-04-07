/**
 * Strategy interfaces for statement and expression lowering.
 * Each language feature implements one or both of these.
 */

import * as ts from "typescript";
import type { IRStatement, IRExpression, IRImport, IRExport, IRParam, EmissionStrategy } from "../ir/nodes";

export const DYNAMIC: EmissionStrategy = { mode: "dynamic", clrType: "class [TsClr.Runtime]TsClr.Runtime.JSValue" };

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
