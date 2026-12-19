/**
 * Type analyzer: uses the TypeScript TypeChecker to determine emission strategies.
 * When TS types prove a value is `number`, `string`, or `boolean`, the expression
 * gets a static emission strategy — enabling native CIL operations.
 *
 * Spec reference: 02-type-system.md §3.4, 12-optimization.md §2
 */

import * as ts from "typescript";
import type { EmissionStrategy } from "../ir/nodes";
import { DYNAMIC, STATIC_NUMBER, STATIC_STRING, STATIC_BOOL } from "../ir/nodes";

export class TypeAnalyzer {
  constructor(private checker: ts.TypeChecker) {}

  /**
   * Determine the emission strategy for a TS expression node.
   * Returns STATIC_NUMBER/STATIC_STRING/STATIC_BOOL when the type is provably primitive,
   * DYNAMIC otherwise.
   */
  getStrategy(node: ts.Node): EmissionStrategy {
    try {
      const type = this.checker.getTypeAtLocation(node);
      const strategy = this.typeToStrategy(type);
      return strategy === STATIC_NUMBER && this.mayBeBigInt(node) ? DYNAMIC : strategy;
    } catch {
      return DYNAMIC;
    }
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
    const flags = this.checker.getTypeAtLocation(node).getFlags();
    if (flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.BigIntLike)) return true;
    if (!(flags & ts.TypeFlags.NumberLike)) return false;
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
      const declaration = this.checker.getSymbolAtLocation(node)?.valueDeclaration;
      return !!declaration && ts.isVariableDeclaration(declaration) && !declaration.type && !!declaration.initializer
        && this.mayBeBigInt(declaration.initializer);
    }
    if (ts.isCallExpression(node)) {
      const declaration = this.checker.getResolvedSignature(node)?.declaration;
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

  private typeToStrategy(type: ts.Type): EmissionStrategy {
    const flags = type.getFlags();

    // Number literal or number type
    if (flags & ts.TypeFlags.NumberLike) return STATIC_NUMBER;

    // String literal or string type
    if (flags & ts.TypeFlags.StringLike) return STATIC_STRING;

    // Boolean literal or boolean type
    if (flags & ts.TypeFlags.BooleanLike) return STATIC_BOOL;

    // Union types: only static if ALL members are the same primitive
    if (type.isUnion()) {
      const strategies = type.types.map(t => this.typeToStrategy(t));
      if (strategies.length > 0 && strategies.every(s => s === strategies[0])) {
        return strategies[0];
      }
      return DYNAMIC;
    }

    // Everything else (object, any, unknown, void, etc.) is dynamic
    return DYNAMIC;
  }
}
