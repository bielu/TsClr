/**
 * CIL type reference constants used throughout the emitter.
 * Spec reference: 05-code-generation.md
 *
 * JSValue is a valuetype (struct) — numbers and booleans are inline, zero heap allocation.
 * All other types (JSObject, JSArray, JSFunction, etc.) remain reference types (classes).
 */

export const JSV = "valuetype [TsClr.Runtime]TsClr.Runtime.CilBinding.JSValue";
export const JSOBJ = "class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSObject";
export const JSARR = "class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSArray";
export const JSFN = "class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSFunction";
export const JSSTR = "class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSString";
export const JSRT = "[TsClr.Runtime]TsClr.Runtime.Operations.JSRuntime";
export const REALM = "[TsClr.Runtime]TsClr.Runtime.Environment.Realm";
export const CLOSURE_ENV = "class [TsClr.Runtime]TsClr.Runtime.CilBinding.ClosureEnv";

// Func<JSValue, JSValue[], JSValue> — the JS function delegate type
export const FUNC3 = `class [System.Runtime]System.Func\`3<${JSV}, ${JSV}[], ${JSV}>`;

// InlineCache for property access optimization
export const INLINE_CACHE = "class [TsClr.Runtime]TsClr.Runtime.CilBinding.InlineCache";
