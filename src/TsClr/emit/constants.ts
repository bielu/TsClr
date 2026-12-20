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

// Additional type references used across emitters
export const JSEXCEPTION = "class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSException";
export const JSBIGINT = "class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSBigInt";
export const JSREGEXP = "class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSRegExp";
export const JSNATIVE = "class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSNativeFunction";
export const PROP_DESC = "class [TsClr.Runtime]TsClr.Runtime.CilBinding.PropertyDescriptor";
export const SYS_MATH = "[System.Runtime]System.Math";
export const SYS_STRING = "[System.Runtime]System.String";

// Runtime operation helpers
export const ASYNC_FUNCTION = "[TsClr.Runtime]TsClr.Runtime.Async.AsyncFunction";
export const LOOP_BODY = "[TsClr.Runtime]TsClr.Runtime.Async.LoopBodyAwaiter";
export const JSPROMISE = "[TsClr.Runtime]TsClr.Runtime.Async.JSPromise";

/** The directive that marks a function whose body becomes a runtime async method; its awaits are calls of $runtime_await */
export const RUNTIME_ASYNC = "$runtime async";
/** The same for generators, whose yields are calls of $runtime_yield. Calling one evaluates what stands before the directive. */
export const RUNTIME_GENERATOR = "$runtime generator";
export const RUNTIME_ASYNC_GENERATOR = "$runtime async generator";
export const GENERATOR_BASE = "[TsClr.Runtime]TsClr.Runtime.Async.GeneratorBase";
export const GENERATOR = "[TsClr.Runtime]TsClr.Runtime.Async.GeneratorObject";
export const ASYNC_GENERATOR = "[TsClr.Runtime]TsClr.Runtime.Async.AsyncGeneratorObject";
export const AWAIT_AWAITER = "[System.Runtime]System.Runtime.CompilerServices.AsyncHelpers::UnsafeAwaitAwaiter";
/** The catch variable of a handler that gets every .NET exception, for $runtime_rethrow (compiler/lower-async.ts) */
export const ANY_ERROR = "$runtime_anyError";
export const ASYNC_HELPERS = "[TsClr.Runtime]TsClr.Runtime.Operations.AsyncHelpers";
export const GENERATOR_HELPERS = "[TsClr.Runtime]TsClr.Runtime.Operations.GeneratorHelpers";
export const MODULE_RESOLVER = "[TsClr.Runtime]TsClr.Runtime.ModuleResolver";
export const BOOTSTRAPPER = "[TsClr.Runtime]TsClr.Runtime.Bootstrapper";
export const TSCLR_CONFIG = "[TsClr.Runtime]TsClr.Runtime.TsClrConfig";
