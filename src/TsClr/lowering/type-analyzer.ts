/**
 * Type analyzer: uses TypeScript's types to determine emission strategies.
 * When TS types prove a value is `number`, `string`, or `boolean`, the expression
 * gets a static emission strategy — enabling native CIL operations.
 *
 * Spec reference: 02-type-system.md §3.4, 12-optimization.md §2
 */

import * as ts from "typescript";
import type { EmissionStrategy } from "../ir/nodes";
import { DYNAMIC, STATIC_NUMBER } from "../ir/nodes";

/** What the analyzer needs to know about the type of a node */
export interface TypeFacts {
  /** Static when every value of the type is the same primitive */
  strategy: EmissionStrategy;
  isNumber: boolean;
  /** any, unknown or bigint */
  unknown: boolean;
}

/** Answers questions about types (see compiler/native-types.ts) */
export interface TypeSource {
  typeFacts(node: ts.Node): TypeFacts;
  /** The declaration a name refers to, if it is in a compiled file */
  variableDeclaration(node: ts.Identifier): ts.Node | undefined;
  /** The function a call runs, if it is in a compiled file */
  calledFunction(node: ts.CallExpression): ts.Node | undefined;
}

export class TypeAnalyzer {
  constructor(private types: TypeSource) {}

  /**
   * Determine the emission strategy for a TS expression node.
   * Returns STATIC_NUMBER/STATIC_STRING/STATIC_BOOL when the type is provably primitive,
   * DYNAMIC otherwise.
   */
  strategyOf(node: ts.Node): EmissionStrategy {
    const { strategy } = this.types.typeFacts(node);
    return strategy === STATIC_NUMBER && this.mayBeBigInt(node) ? DYNAMIC : strategy;
  }

  private readonly bigIntCandidates = new Map<ts.Node, boolean>();

  /**
   * TypeScript types `a * b` as number when both are `any`, and a variable or function that gets it too. They may be
   * BigInts; with one operand that is certainly a number they cannot be, since mixing the two throws.
   */
  private mayBeBigInt(node: ts.Node): boolean {
    const known = this.bigIntCandidates.get(node);
    if (known !== undefined) return known;
    this.bigIntCandidates.set(node, false); // what a recursive function returns is decided by its other returns
    const result = this.computeMayBeBigInt(node);
    this.bigIntCandidates.set(node, result);
    return result;
  }

  private computeMayBeBigInt(node: ts.Node): boolean {
    const { isNumber, unknown } = this.types.typeFacts(node);
    if (unknown) return true;
    if (!isNumber) return false;
    if (ts.isParenthesizedExpression(node)) return this.mayBeBigInt(node.expression);
    if (ts.isConditionalExpression(node)) return this.mayBeBigInt(node.whenTrue) || this.mayBeBigInt(node.whenFalse);
    if (ts.isPostfixUnaryExpression(node)) return this.mayBeBigInt(node.operand);
    if (ts.isPrefixUnaryExpression(node)) return node.operator !== ts.SyntaxKind.PlusToken && this.mayBeBigInt(node.operand);
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op === ts.SyntaxKind.EqualsToken || op === ts.SyntaxKind.CommaToken) return this.mayBeBigInt(node.right);
      if (op === ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken) return false;
      return this.mayBeBigInt(node.left) && this.mayBeBigInt(node.right);
    }
    if (ts.isIdentifier(node)) {
      const declaration = this.types.variableDeclaration(node);
      return !!declaration && ts.isVariableDeclaration(declaration) && !declaration.type && !!declaration.initializer
        && this.mayBeBigInt(declaration.initializer);
    }
    if (ts.isCallExpression(node)) {
      const declaration = this.types.calledFunction(node);
      if (!declaration || !ts.isFunctionLike(declaration) || declaration.type || !("body" in declaration) || !declaration.body) return false;
      const { body } = declaration as ts.FunctionLikeDeclaration;
      if (!ts.isBlock(body!)) return this.mayBeBigInt(body!);
      let found = false;
      const visit = (child: ts.Node): void => {
        if (found || ts.isFunctionLike(child)) return;
        if (ts.isReturnStatement(child) && child.expression) found = this.mayBeBigInt(child.expression);
        else ts.forEachChild(child, visit);
      };
      visit(body!);
      return found;
    }
    return false;
  }
}
