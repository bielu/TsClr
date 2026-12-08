/**
 * Shared context interface for expression sub-emitters.
 * Allows sub-handlers to emit sub-expressions and access emit state
 * without depending on the full ExpressionWriter class.
 */

import type { IRExpression } from "../ir/nodes";
import type { EmitState } from "./emit-state";

export interface ExpressionEmitContext {
  /** The emit state (IL writer, locals, module vars, etc.) */
  readonly s: EmitState;
  /** Emit any expression recursively */
  emit(expr: IRExpression): void;
  /** Emit an expression and ensure result is a float64 on the stack */
  emitAsFloat64(expr: IRExpression): void;
  /** Store a value to an assignment target (identifier, property, element) */
  emitStoreTarget(target: any): void;
  preEvaluateAssignmentTarget(target: IRExpression): IRExpression;
  /** Emit a property name string load (cached in a static field) */
  emitPropertyNameLoad(name: string): void;
  /** Emit a JSValue[] array from expression list */
  emitJSValueArray(exprs: IRExpression[]): void;
  /** Emit a CallFuncN (optimized N-arg call) */
  emitCallFuncN(argCount: number): void;
  /** Emit expression ensuring float64 on stack */
  emitAsFloat64(expr: IRExpression): void;
  /** Emit expression ensuring JSValue on stack */
  emitAsJSValue(expr: IRExpression): void;
  /** Emit expression ensuring string on stack */
  emitAsString(expr: IRExpression): void;
}
