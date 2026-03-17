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
      return this.typeToStrategy(type);
    } catch {
      return DYNAMIC;
    }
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
