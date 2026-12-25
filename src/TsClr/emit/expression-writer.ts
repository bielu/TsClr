/**
 * Expression emission handler.
 * Extracted from emitter.ts — pure mechanical refactoring.
 */

import type { IRExpression, IRParam, IRFunctionDecl, IRStatement } from "../ir/nodes";
import { DYNAMIC } from "../ir/nodes";
import { ILWriter, emitLinkedImport, emitNativeImport, escapeILString, isNodeBuiltin, methodLabel, sanitizeName } from "./il-writer";
import { JSV, JSOBJ, JSARR, JSSTR, JSRT, REALM, FUNC3, CLOSURE_ENV, SYS_MATH, SYS_STRING, JSBIGINT, JSFN, ASYNC_HELPERS, ASYNC_FUNCTION, JSPROMISE, LOOP_BODY, GENERATOR_HELPERS, GENERATOR_BASE, GENERATOR, ASYNC_GENERATOR, AWAIT_AWAITER, INLINE_CACHE } from "./constants";
import { EmitState, type ExpressionHandler, expectedArgumentCount } from "./emit-state";
import type { ExpressionEmitContext } from "./expression-emit-context";
import { OperatorEmitter } from "./expressions/operator-emitter";

/**
 * Format a JS number for CIL `ldc.r8`. ilasm can struggle with very large
 * integer literals (>15 significant digits) because it parses them as
 * decimal and loses precision. For safety, emit such values in scientific
 * notation which ilasm handles correctly.
 */
function formatDoubleForIL(value: number): string {
  if (Object.is(value, -0)) return "-0.0";
  if (!Number.isFinite(value)) {
    // NaN / Infinity / -Infinity are handled elsewhere, but just in case:
    if (Number.isNaN(value)) return "(00 00 00 00 00 00 F8 7F)";
    return value > 0 ? "(00 00 00 00 00 00 F0 7F)" : "(00 00 00 00 00 00 F0 FF)";
  }
  const s = String(value);
  // If JavaScript already uses exponential notation (e.g. "1e+20"), ilasm
  // doesn't understand the '+' sign in the exponent — rewrite as e.g. "1e20".
  // Also handle negative exponents which ilasm does understand.
  if (/[eE]/.test(s)) {
    // Rewrite to a form ilasm accepts: strip '+' from positive exponent
    return s.replace(/[eE]\+?/, 'e');
  }
  // If the decimal string is too long (>15 digits), precision may be lost
  // by ilasm. Use toPrecision to get a scientific notation form.
  const digits = s.replace(/[-.]/, '');
  if (digits.length > 15) {
    // Use exponential form
    return value.toExponential().replace(/[eE]\+?/, 'e');
  }
  return s;
}

// Names that are always resolved from the global object (not module fields)
const GLOBAL_NAMES = new Set([
  "console", "Math", "globalThis", "undefined", "NaN", "Infinity",
  "isNaN", "isFinite", "parseInt", "parseFloat",
  "Object", "Array", "Function", "String", "Number", "Boolean",
  "Error", "AggregateError", "TypeError", "RangeError", "ReferenceError", "SyntaxError",
  "JSON", "Date", "RegExp", "Map", "Set", "WeakMap", "WeakSet",
  "Promise", "Symbol", "Proxy", "Reflect", "WeakRef",
]);

/** The local that holds the receiver of a method call while the method is read; no variable can have this name */
const SHARED_RECEIVER = "(receiver)";

export class ExpressionWriter implements ExpressionHandler, ExpressionEmitContext {
  private operators: OperatorEmitter;
  private _skipStrictUndeclaredCheck = false;

  constructor(public s: EmitState) {
    this.operators = new OperatorEmitter(this);
  }

  /** A literal is one object in the whole process, so property names are nearly always equal by reference */
  emitPropertyNameLoad(name: string): void {
    this.s.w.emit(`ldstr "${escapeILString(name)}"`);
  }

  /** The address of a static int where one read of a property remembers the place it found the property at */
  private emitNewCachedSlot(): void {
    const field = `'$slot_${this.s.cachedSlotCount++}'`;
    this.s.w.emit(`ldsflda int32 ${this.s.currentModuleClass}::${field}`);
  }

  /**
   * Emit an expression. ALWAYS produces a JSValue on the stack.
   * Static-typed expressions are auto-boxed at the end.
   * This is the safe method to call from statement/call/assignment emitters.
   */
  emit(expr: IRExpression): void {
    if (expr.kind === "Literal" && typeof expr.value === "number") {
      this.emitBoxedNumber(expr.value);
      return;
    }
    this.emitRaw(expr);

    // Auto-box: convert native types to JSValue when needed.
    const producesFloat64 =
      (expr.kind === "Literal" && expr.strategy?.clrType === "float64" && expr.strategy?.mode === "static") ||
      (expr.kind === "BinaryOp" && expr.strategy?.clrType === "float64" && expr.strategy?.mode === "static") ||
      (expr.kind === "BinaryOp" && this.s.isEffectivelyFloat64((expr as any).left) && this.s.isEffectivelyFloat64((expr as any).right)
        && ["+", "-", "*", "/", "%", "**"].includes((expr as any).op)) ||
      (expr.kind === "Identifier" && this.s.staticNumberLocals.has((expr as any).name)) ||
      (expr.kind === "UpdateOp" && (expr as any).operand?.kind === "Identifier" && this.s.staticNumberLocals.has((expr as any).operand.name));

    const producesBool =
      (expr.kind === "BinaryOp" && expr.strategy?.clrType === "bool" && expr.strategy?.mode === "static")
      || (expr.kind === "BinaryOp"
        && ["<", ">", "<=", ">=", "===", "!==", "==", "!="].includes((expr as any).op)
        && this.s.isEffectivelyFloat64((expr as any).left)
        && this.s.isEffectivelyFloat64((expr as any).right));

    if (producesFloat64) {
      this.s.emitBoxDouble();
    } else if (producesBool) {
      this.s.emitBoxBool();
    }
  }

  /**
   * Emit an expression in its native type (float64/string/bool for static, JSValue for dynamic).
   * Used internally by the static path in emitBinaryOp and emitAs* helpers.
   */
  emitRaw(expr: IRExpression): void {
    switch (expr.kind) {
      case "Literal":
        this.emitLiteral(expr);
        break;
      case "Identifier":
        this.emitIdentifier(expr);
        break;
      case "BinaryOp":
        this.operators.emitBinaryOp(expr);
        break;
      case "UnaryOp":
        this.operators.emitUnaryOp(expr);
        break;
      case "UpdateOp":
        this.operators.emitUpdateOp(expr);
        break;
      case "Call":
        this.emitCall(expr);
        break;
      case "New":
        this.emitNew(expr);
        break;
      case "PropertyAccess":
        this.emitPropertyAccess(expr);
        break;
      case "ElementAccess":
        this.emit(expr.object);
        this.emit(expr.index);
        this.s.w.emit(`call ${JSV} ${JSV}::GetPropJSV(${JSV}, ${JSV})`);
        break;
      case "Assignment":
        this.emitAssignment(expr);
        break;
      case "Conditional":
        this.emitConditional(expr);
        break;
      case "Logical":
        this.emitLogical(expr);
        break;
      case "ObjectLiteral":
        this.emitObjectLiteral(expr);
        break;
      case "ArrayLiteral":
        this.emitArrayLiteral(expr);
        break;
      case "Function":
        this.emitFunctionExpression(expr);
        break;
      case "TemplateLiteral":
        this.emitTemplateLiteral(expr);
        break;
      case "TypeOf":
        // typeof undeclaredVar should return "undefined", not throw ReferenceError
        this._skipStrictUndeclaredCheck = true;
        this.emit(expr.operand);
        this._skipStrictUndeclaredCheck = false;
        this.s.w.emit(`call ${JSV} ${JSRT}::TypeOf(${JSV})`);
        break;
      case "InstanceOf":
        this.emit(expr.left);
        this.emit(expr.right);
        this.s.w.emit(`call bool ${JSRT}::InstanceOf(${JSV}, ${JSV})`);
        this.s.emitBoxBool();
        break;
      default:
        this.s.w.emit(`// TODO expression: ${(expr as any).kind}`);
        this.s.emitLoadUndefined();
    }
  }

  /** Most numbers in code are small integers, which take two bytes as an int32 and nine as a float64 */
  private emitBoxedNumber(value: number): void {
    if (value === (value | 0) && !Object.is(value, -0)) {
      this.s.w.emit(`ldc.i4 ${value}`);
      this.s.w.emit(`call ${JSV} ${JSV}::FromInt32(int32)`);
    } else {
      this.s.w.emit(`ldc.r8 ${formatDoubleForIL(value)}`);
      this.s.emitBoxDouble();
    }
  }

  /** Emit an expression of which only the truth counts: leaves 0 or 1 on the stack, for brtrue and brfalse, and not a JSValue */
  emitCondition(expr: IRExpression): void {
    if (expr.kind === "BinaryOp" && this.operators.emitComparison(expr)) return;
    if (expr.kind === "UnaryOp" && expr.op === "!") {
      this.emitCondition(expr.operand);
      this.s.w.emit(`ldc.i4.0`);
      this.s.w.emit(`ceq`);
    } else if (expr.kind === "Logical" && expr.op !== "??") {
      const shortCircuit = this.s.w.newLabel("SHORT");
      this.emitCondition(expr.left);
      this.s.w.emit(`dup`);
      this.s.w.emit(`${expr.op === "&&" ? "brfalse" : "brtrue"} ${shortCircuit}`);
      this.s.w.emit(`pop`);
      this.emitCondition(expr.right);
      this.s.w.emit(`${shortCircuit}:`);
    } else {
      this.emit(expr);
      this.s.emitToBoolean();
    }
  }

  /** Emit an expression of which the value is not used; leaves nothing on the stack */
  emitDiscarded(expr: IRExpression): void {
    if (expr.kind === "Logical" && expr.op !== "??") {
      const end = this.s.w.newLabel("SHORT");
      this.emitCondition(expr.left);
      this.s.w.emit(`${expr.op === "&&" ? "brfalse" : "brtrue"} ${end}`);
      this.emitDiscarded(expr.right);
      this.s.w.emit(`${end}:`);
    } else if (expr.kind === "Assignment" && expr.op === "=") {
      const target = this.preEvaluateAssignmentTarget(expr.target);
      this.emit(expr.value);
      this.emitStoreTarget(target);
    } else {
      this.emit(expr);
      this.s.w.emit(`pop`);
    }
  }

  private emitLiteral(lit: { value: string | number | boolean | null | undefined; strategy?: any; __bigint?: boolean }): void {
    // BigInt literal
    if ((lit as any).__bigint && typeof lit.value === "string") {
      this.s.w.emit(`ldstr "${escapeILString(lit.value)}"`);
      this.s.w.emit(`call ${JSBIGINT} ${JSBIGINT}::From(string)`);
      this.s.w.emit(`call ${JSV} ${JSV}::FromBigInt(${JSBIGINT})`);
      return;
    }

    if (lit.value === undefined) {
      this.s.emitLoadUndefined();
    } else if (lit.value === null) {
      this.s.emitLoadNull();
    } else if (typeof lit.value === "boolean") {
      if (lit.strategy?.mode === "static") {
        this.s.w.emit(lit.value ? `ldc.i4.1` : `ldc.i4.0`);
      } else {
        if (lit.value) { this.s.emitLoadTrue(); } else { this.s.emitLoadFalse(); }
      }
    } else if (typeof lit.value === "number") {
      if (lit.strategy?.mode === "static") {
        this.s.w.emit(`ldc.r8 ${formatDoubleForIL(lit.value)}`);
      } else {
        this.emitBoxedNumber(lit.value);
      }
    } else if (typeof lit.value === "string") {
      this.s.w.emit(`ldstr "${escapeILString(lit.value)}"`);
      // Only box if dynamic path
      if (lit.strategy?.mode !== "static") {
        this.s.emitBoxString();
      }
    }
  }

  private emitIdentifier(id: { name: string; binding: string; strategy?: any }): void {
    if (id.name === "this") {
      // Check if 'this' is captured from an outer scope (arrow functions)
      if (this.s.readsClosure.includes("this")) {
        this.emitClosureRead("this");
      } else if (this.s.locals.has("this")) {
        this.s.loadLocal("this");
      } else if (this.s.isInModuleInit) {
        // In module-level code, 'this' is globalThis (or undefined in strict mode)
        this.s.emitRealmCurrent();
        this.s.w.emit(`callvirt instance ${JSOBJ} ${REALM}::get_GlobalObject()`);
        this.s.emitWrapObject();
      } else {
        this.s.w.emit(`ldarg.0`); // thisArg
      }
      return;
    }

    // Check if this variable is captured from an outer scope (read from ClosureEnv.Current)
    if (this.s.readsClosure.includes(id.name)) {
      this.emitClosureRead(id.name);
      return;
    }

    // If this variable is shared with inner closures (capturedVars) AND is a local,
    // read from ClosureEnv to see mutations made by callbacks.
    // Only apply for function-scoped vars (not module vars, not import bindings,
    // and not function params — params are synced to env at start so local is fine for reads).
    // A module variable or function is a static field, not a local, while the module initialiser runs; inside a function
    // a local of the same name is a different variable and does share its slot with the closures.
    const isModuleLevelName = this.s.isInModuleInit && (this.s.moduleVarNames.has(id.name) || this.s.functionDeclNames.has(id.name));
    if (this.s.capturedVars.has(id.name) && this.s.locals.has("$env")
        && this.s.locals.has(id.name) && !isModuleLevelName
        && !this.s.importBindings.has(id.name)
        && id.name !== "this" && id.name !== "arguments") {
      const slot = this.s.capturedVars.get(id.name)!;
      this.s.loadLocal("$env");
      this.s.w.emit(`ldc.i4 ${slot}`);
      this.s.w.emit(`callvirt instance ${JSV} ${CLOSURE_ENV}::Get(int32)`);
      return;
    }

    // Mapped arguments: read parameter from $paramStore to reflect arguments[i] writes
    if (this.s.usesMappedArguments && this.s.parameterIndices.has(id.name) && this.s.locals.has("$paramStore")) {
      this.s.loadLocal("$paramStore");
      this.s.w.emit(`ldc.i4 ${this.s.parameterIndices.get(id.name)}`);
      this.s.w.emit(`ldelem ${JSV}`);
      return;
    }

    // Check for local variable
    if (this.s.locals.has(id.name)) {
      this.s.loadLocal(id.name);
      // TDZ check for parameters during default value evaluation
      if (this.s.paramTDZVars.has(id.name)) {
        this.s.w.emit(`ldstr "${escapeILString(id.name)}"`);
        this.s.w.emit(`call ${JSV} ${JSV}::CheckTDZ(${JSV}, string)`);
      }
      return;
    }

    // Check for imported binding (cross-module)
    if (this.s.importBindings.has(id.name)) {
      const binding = this.s.importBindings.get(id.name)!;
      if (binding.isNative) {
        emitNativeImport(this.s.w, binding.source ?? id.name, binding.exportName);
        return;
      }
      emitLinkedImport(this.s.w, binding);
      return;
    }

    // Check for module-level variable (static field)
    if (this.s.moduleVarNames.has(id.name)) {
      this.s.w.emit(`ldsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(id.name)}`);
      // TDZ check for let/const module vars
      if (this.s.moduleTDZVars.has(id.name)) {
        this.s.w.emit(`ldstr "${escapeILString(id.name)}"`);
        this.s.w.emit(`call ${JSV} ${JSV}::CheckTDZ(${JSV}, string)`);
      }
      return;
    }

    if (id.name === "undefined") { // a constant of the global object
      this.s.emitLoadUndefined();
      return;
    }

    // Resolve from the global object. A name it does not have is a ReferenceError (ES §6.2.4.5 GetValue step 3), but not for typeof
    this.emitPropertyNameLoad(id.name);
    this.emitNewCachedSlot();
    this.s.w.emit(`call ${JSV} ${JSRT}::${this._skipStrictUndeclaredCheck ? "GetGlobalOrUndefined" : "GetGlobal"}(string, int32&)`);
  }

  /** .NET can only suspend a method marked for it; elsewhere an await would give a wrong program */
  private requireRuntimeAsync(): void {
    if (!this.s.suspendedResultClass) throw new Error(`await or yield outside a function that can be suspended (in ${this.s.currentFunctionName})`);
  }

  /** Waits for the promise on the stack, which leaves its value there or throws its reason */
  private emitAwaitPromise(): void {
    this.s.w.emit(`dup`);
    this.s.w.emit(`call void ${AWAIT_AWAITER}<class ${JSPROMISE}>(!!0)`);
    this.s.w.emit(`call ${JSV} ${ASYNC_FUNCTION}::Result(class ${JSPROMISE})`);
  }

  /** Emits what loads the generator: the argument of its body, or the variable that a loop body inside it was given */
  private prepareGenerator(variable: IRExpression | undefined, generatorClass: string): () => void {
    this.requireRuntimeAsync();
    if (!variable) return () => this.s.w.emit("ldarg.2");
    const local = "$generator_" + this.s.w.newLabel("");
    this.s.addLocal(local, `class ${generatorClass}`);
    this.emit(variable);
    this.s.w.emit(`call class ${GENERATOR_BASE} ${GENERATOR_BASE}::From(${JSV})`);
    this.s.w.emit(`castclass ${generatorClass}`);
    this.s.storeLocal(local);
    return () => this.s.loadLocal(local);
  }

  /** After a value was handed out by an async generator: wait for the next request, and for the value of a return() */
  private emitAsyncSuspension(load: () => void): void {
    const resumed = this.s.w.newLabel("YIELD_RESUMED"), received = this.s.w.newLabel("YIELD_RECEIVED");
    load();
    this.s.w.emit(`callvirt instance bool ${ASYNC_GENERATOR}::get_MustSuspend()`);
    this.s.w.emit(`brfalse ${resumed}`);
    load();
    this.s.w.emit(`call void ${AWAIT_AWAITER}<class ${ASYNC_GENERATOR}>(!!0)`);
    this.s.w.emit(`${resumed}:`);
    load();
    this.s.w.emit(`callvirt instance bool ${ASYNC_GENERATOR}::get_IsReturning()`);
    this.s.w.emit(`brfalse ${received}`);
    load();
    load();
    this.s.w.emit(`callvirt instance class ${JSPROMISE} ${ASYNC_GENERATOR}::ReturnToAwait()`);
    this.emitAwaitPromise();
    this.s.w.emit(`callvirt instance void ${ASYNC_GENERATOR}::SetReturnValue(${JSV})`);
    this.s.w.emit(`${received}:`);
  }

  /** yield* iterable: every step of the inner iterator until it is done */
  private emitDelegation(args: IRExpression[], isAsync: boolean): void {
    const generator = isAsync ? ASYNC_GENERATOR : GENERATOR;
    const load = this.prepareGenerator(args[1], generator);
    const step = this.s.w.newLabel("DELEGATE_STEP"), done = this.s.w.newLabel("DELEGATE_DONE");
    load();
    this.emit(args[0]);
    this.s.w.emit(`callvirt instance void ${generator}::DelegateStart(${JSV})`);
    this.s.w.emit(`${step}:`);
    load();
    if (isAsync) {
      load();
      this.s.w.emit(`callvirt instance class ${JSPROMISE} ${generator}::DelegateCall()`);
      this.emitAwaitPromise();
      this.s.w.emit(`callvirt instance bool ${generator}::DelegateAccept(${JSV})`);
    } else {
      this.s.w.emit(`callvirt instance bool ${generator}::DelegateStep()`);
    }
    this.s.w.emit(`brtrue ${done}`);
    if (isAsync) {
      this.emitAsyncSuspension(load);
    } else {
      load();
      this.s.w.emit(`call void ${AWAIT_AWAITER}<class ${generator}>(!!0)`);
    }
    this.s.w.emit(`br ${step}`);
    this.s.w.emit(`${done}:`);
    load();
    this.s.w.emit(`callvirt instance ${JSV} ${GENERATOR_BASE}::DelegateResult()`);
  }

  /** yield value */
  private emitYield(args: IRExpression[], isAsync: boolean): void {
    const generator = isAsync ? ASYNC_GENERATOR : GENERATOR;
    const load = this.prepareGenerator(args[1], generator);
    load();
    this.emit(args[0]);
    this.s.w.emit(`callvirt instance void ${GENERATOR_BASE}::Yield(${JSV})`);
    if (isAsync) {
      this.emitAsyncSuspension(load);
    } else {
      load();
      this.s.w.emit(`call void ${AWAIT_AWAITER}<class ${generator}>(!!0)`);
    }
    load();
    this.s.w.emit(`callvirt instance ${JSV} ${GENERATOR_BASE}::Resumed()`);
  }

  /** Read a captured variable from ClosureEnv.Current */
  emitClosureRead(name: string): void {
    if (this.s.locals.has("$env_cache")) {
      this.s.loadLocal("$env_cache");
    } else {
      this.s.w.emit(`call ${CLOSURE_ENV} ${CLOSURE_ENV}::get_Current()`);
    }
    const slot = this.s.closureSlotMap.get(name);
    if (slot !== undefined) {
      this.s.w.emit(`ldc.i4 ${slot}`);
      this.s.w.emit(`callvirt instance ${JSV} ${CLOSURE_ENV}::Get(int32)`);
    } else {
      this.s.w.emit(`pop`);
      this.s.emitLoadUndefined();
    }
  }

  /** Write to a captured variable in ClosureEnv.Current */
  emitClosureWrite(name: string): void {
    const slot = this.s.closureSlotMap.get(name);
    if (slot !== undefined) {
      const tmp = "$cw_tmp_" + this.s.w.newLabel("");
      if (!this.s.locals.has(tmp)) this.s.addLocal(tmp, JSV);
      this.s.storeLocal(tmp);
      if (this.s.locals.has("$env_cache")) {
        this.s.loadLocal("$env_cache");
      } else {
        this.s.w.emit(`call ${CLOSURE_ENV} ${CLOSURE_ENV}::get_Current()`);
      }
      this.s.w.emit(`ldc.i4 ${slot}`);
      this.s.loadLocal(tmp);
      this.s.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
    }
  }


  private emitCall(call: { callee: IRExpression; thisArg: IRExpression | null; args: IRExpression[]; calleeIsShadowed?: boolean }): void {
    // A linked require() runs the module if it has not run yet, then reads its exports
    const [first] = call.args;
    if (call.callee.kind === "Identifier" && call.callee.name === "require" && first?.kind === "Literal") {
      const required = this.s.requireTargets.get(String(first.value));
      if (required) {
        this.s.w.emit(`call void ${required.moduleClass}::'$Initialize'()`);
        const name = required.commonJs ? "default" : "*";
        this.s.w.emit(`call ${JSV} ${required.moduleClass}::${sanitizeName("$GetExport$" + name)}()`);
        return;
      }
    }

    // import("x") of a module that is part of the compilation: run it if it has not run, hand out its namespace in a settled promise
    if (call.callee.kind === "Identifier" && call.callee.name === "$dynamicImport" && first?.kind === "Literal") {
      const linked = this.s.requireTargets.get("\0import:" + String(first.value));
      if (linked) {
        this.s.w.emit(`call void ${linked.moduleClass}::'$Initialize'()`);
        this.s.w.emit(`call ${JSV} ${linked.moduleClass}::${sanitizeName("$GetExport$*")}()`);
        this.s.w.emit(`call ${JSV} ${ASYNC_HELPERS}::ResolvedPromise(${JSV})`);
      } else if (isNodeBuiltin(String(first.value))) {
        emitNativeImport(this.s.w, String(first.value), "*");
        this.s.w.emit(`call ${JSV} ${ASYNC_HELPERS}::ResolvedPromise(${JSV})`);
      } else {
        this.emit(call.args[1]); // not part of the compilation: the promise that rejects
      }
      return;
    }

    // Runtime helper dispatch — map of $runtime_xxx names to emitters
    const runtimeHelpers: Record<string, () => void> = {
      "$runtime_keys": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::GetOwnKeys(${JSV})`);
      },
      "$runtime_getIterator": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::GetIterator(${JSV})`);
      },
      "$runtime_destructure": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::Destructure(${JSV})`);
      },
      "$runtime_destructureNames": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::DestructureNames(${JSV})`);
      },
      "$runtime_destructureName": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`ldc.i4 ${Number((call.args[1] as { value?: unknown }).value)}`);
        this.s.w.emit(`call ${JSV} ${JSRT}::DestructureName(${JSV}, int32)`);
      },
      "$runtime_destructureNamesClose": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::DestructureNamesClose(${JSV})`);
      },
      "$runtime_destructureNext": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::DestructureNext(${JSV})`);
      },
      "$runtime_destructureRest": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::DestructureRest(${JSV})`);
      },
      "$runtime_destructureClose": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::DestructureClose(${JSV})`);
      },
      "$runtime_iteratorRest": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::IteratorRest(${JSV})`);
      },
      "$runtime_iteratorClose": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::IteratorClose(${JSV})`);
      },
      "$runtime_iteratorCloseSafe": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::IteratorCloseSafe(${JSV})`);
      },
      "$runtime_requireObjectCoercible": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::RequireObjectCoercible(${JSV})`);
      },
      "$runtime_toPropertyKey": () => {
        // ToPropertyKey: if symbol, keep as-is; otherwise ToString
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${JSRT}::ToPropertyKey(${JSV})`);
      },
      "$runtime_generatorFunction": () => {
        for (const arg of call.args) this.emit(arg);
        this.s.w.emit(`call ${JSV} ${JSRT}::GeneratorFunction(${JSV}, ${JSV}, ${JSV})`);
      },
      "$runtime_throwTypeError": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call string ${JSV}::ToStr(${JSV})`);
        this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSTypeError::.ctor(string)`);
        this.s.w.emit(`throw`);
      },
      "$runtime_throwReferenceError": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call string ${JSV}::ToStr(${JSV})`);
        this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSReferenceError::.ctor(string)`);
        this.s.w.emit(`throw`);
      },
      // await in a function whose body .NET suspends itself (compiler/lower-async.ts, emit/function-writer.ts)
      "$runtime_await": () => {
        this.requireRuntimeAsync();
        this.emit(call.args[0]);
        this.s.w.emit(`call class ${JSPROMISE} ${ASYNC_FUNCTION}::ToAwait(${JSV})`);
        this.s.w.emit(`dup`);
        this.s.w.emit(`call void ${AWAIT_AWAITER}<class ${JSPROMISE}>(!!0)`);
        this.s.w.emit(`call ${JSV} ${ASYNC_FUNCTION}::Result(class ${JSPROMISE})`);
      },
      // The body of a loop that is a function of its own: the loop goes on as soon as it ends, not in a later microtask
      "$runtime_awaitLoop": () => {
        this.requireRuntimeAsync();
        const ended = this.s.w.newLabel("LOOP_BODY_ENDED");
        this.emit(call.args[0]);
        this.s.w.emit(`call class ${JSPROMISE} ${ASYNC_FUNCTION}::ToAwait(${JSV})`);
        this.s.w.emit(`dup`);
        this.s.w.emit(`callvirt instance bool ${JSPROMISE}::get_IsSettled()`);
        this.s.w.emit(`brtrue ${ended}`);
        this.s.w.emit(`dup`);
        this.s.w.emit(`newobj instance void ${LOOP_BODY}::.ctor(class ${JSPROMISE})`);
        this.s.w.emit(`call void ${AWAIT_AWAITER}<class ${LOOP_BODY}>(!!0)`);
        this.s.w.emit(`${ended}:`);
        this.s.w.emit(`call ${JSV} ${ASYNC_FUNCTION}::Result(class ${JSPROMISE})`);
      },
      "$runtime_returned": () => this.emit(call.args[0]),
      "$runtime_yield": () => this.emitYield(call.args, false),
      "$runtime_yieldAsync": () => this.emitYield(call.args, true),
      "$runtime_yieldAll": () => this.emitDelegation(call.args, false),
      "$runtime_yieldAllAsync": () => this.emitDelegation(call.args, true),
      "$runtime_currentGenerator": () => {
        this.requireRuntimeAsync();
        this.s.w.emit("ldarg.2");
        this.s.w.emit(`call ${JSV} ${JSV}::FromObject(${JSOBJ})`);
      },
      // Variables used before their declaration may have run, and assignments to constants (compiler/early-access.ts)
      "$runtime_uninitialized": () => this.s.w.emit(`ldsfld ${JSV} ${JSV}::TDZ`),
      "$runtime_initialized": () => {
        const [variable, name, then] = call.args;
        this.emitInitializedCheck(variable, name);
        if (!then) return;
        this.s.w.emit("pop");
        this.emit(then);
      },
      "$runtime_assigned": () => {
        const [value, variable, name] = call.args;
        this.emit(value);
        this.emitInitializedCheck(variable, name);
        this.s.w.emit("pop");
      },
      "$runtime_assignedToConstant": () => {
        for (const arg of call.args) { this.emit(arg); this.s.w.emit("pop"); }
        this.s.w.emit(`call ${JSV} ${JSRT}::AssignedToConstant()`);
      },
      "$runtime_rethrow": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${ASYNC_FUNCTION}::Rethrow(${JSV})`);
      },
      "$runtime_asyncIterator": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.Async.AsyncIteration::GetAsyncIterator(${JSV})`);
      },
      "$runtime_awaitSync": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${ASYNC_HELPERS}::AwaitSync(${JSV})`);
      },
      "$runtime_createIterator": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${GENERATOR_HELPERS}::CreateIterator(${JSV})`);
      },
      "$runtime_createLazyIterator": () => {
        this.emit(call.args[0]); // body function
        this.emit(call.args[1]); // thisArg
        this.emit(call.args[2]); // arguments
        this.s.w.emit(`call ${JSV} ${GENERATOR_HELPERS}::CreateLazyIterator(${JSV}, ${JSV}, ${JSV})`);
      },
      "$runtime_createYieldCollector": () => {
        this.s.emitCreateArray();
        this.s.emitWrapObject();
      },
      "$runtime_getYieldFn": () => {
        this.emit(call.args[0]);
        this.s.w.emit(`call ${JSV} ${GENERATOR_HELPERS}::CreateYieldFunction(${JSV})`);
      },
      "$runtime_yieldDelegate": () => {
        this.emit(call.args[0]); // $yield function
        this.emit(call.args[1]); // iterable
        this.s.w.emit(`call ${JSV} ${GENERATOR_HELPERS}::YieldDelegate(${JSV}, ${JSV})`);
      },
      "$runtime_objectRest": () => {
        this.emit(call.args[0]);
        this.emit(call.args[1]);
        this.s.w.emit(`call ${JSV} ${JSRT}::ObjectRest(${JSV}, ${JSV})`);
      },
      "$runtime_copyProperties": () => {
        // CopyProperties(target, source) — copies parent fields to child object
        // target is "this" (a JSValue), source is the super call result (a JSValue)
        this.emit(call.args[0]); // this (JSValue)
        this.emit(call.args[1]); // superResult (JSValue)
        this.s.w.emit(`call void ${JSRT}::CopyPropertiesFromJSValue(${JSV}, ${JSV})`);
        this.s.emitLoadUndefined(); // runtime helpers must push a value
      },
      // super(...) of a class in a function: what the parent made of `this`, and what `this` is from there on
      "$runtime_superConstruct": () => {
        this.emit(call.args[0]); // this
        this.emit(call.args[1]); // the parent
        this.emitJSValueArray(call.args.slice(2));
        this.s.w.emit(`call ${JSV} ${JSRT}::SuperConstruct(${JSV}, ${JSV}, ${JSV}[])`);
      },
      "$runtime_bindSuper": () => {
        this.emit(call.args[0]); // this
        this.emit(call.args[1]); // what super(...) returned
        this.s.w.emit(`call ${JSV} ${JSRT}::BindSuper(${JSV}, ${JSV})`);
      },
    };

    // an own key only: a function named hasOwnProperty, toString or valueOf would otherwise find Object.prototype's method here and emit nothing
    if (call.callee.kind === "Identifier" && Object.prototype.hasOwnProperty.call(runtimeHelpers, call.callee.name)) {
      runtimeHelpers[call.callee.name]();
      return;
    }

    // Special: super(args) in a class constructor
    if (call.callee.kind === "Identifier" && call.callee.name === "super" && this.s.currentSuperClassName) {
      // Call the super constructor first (parent constructor side effects must run)
      // Store result to temp for guard check before binding to this.
      if (!this.s.locals.has("$superResult_tmp")) this.s.addLocal("$superResult_tmp", JSV);
      const superName = this.s.currentSuperClassName;
      // Only a class of this module has a $new_ method. For any other parent (imported,
      // global, or a variable holding a function) load it as a value and call ConstructFunc
      if (this.s.importBindings.has(superName) || !this.s.moduleClassNames.has(superName)) {
        this.s.loadLocal("$obj");
        this.s.loadLocal("$obj");
        this.s.emitWrapObject(); // a compiled parent initialises this instance
        this.emit({ ...call.callee, name: superName } as IRExpression);
        if (call.args.length === 1 && call.args[0].kind === "Spread"
            && call.args[0].argument.kind === "Identifier" && call.args[0].argument.name === "$passthrough_args") {
          this.s.w.emit(`ldarg.1`); // forward the constructor's own arguments
        } else {
          this.emitJSValueArray(call.args);
        }
        this.s.w.emit(`call ${JSV} ${JSRT}::SuperConstruct(${JSV}, ${JSV}, ${JSV}[])`);
        // Stack: [$obj, superResult]
        this.s.storeLocal("$superResult_tmp");
        this.s.w.emit(`pop`); // pop $obj — will re-push after guard
      } else {
        this.s.loadLocal("$obj");
        this.s.emitWrapObject(); // the parent initialises this instance
        // Handle super(...args) — if single spread arg of the raw args param, forward directly
        if (call.args.length === 1 && call.args[0].kind === "Spread"
            && call.args[0].argument.kind === "Identifier" && call.args[0].argument.name === "$passthrough_args") {
          // Forward raw args array from the constructor
          this.s.w.emit(`ldarg.1`); // args parameter
        } else {
          this.emitJSValueArray(call.args);
        }
        this.s.w.emit(`call ${JSV} ${this.s.currentModuleClass}::${sanitizeName("$new_" + this.s.currentSuperClassName)}(${JSV}, ${JSV}[])`);
        // Stack: [superResult]
        this.s.storeLocal("$superResult_tmp");
      }

      // Guard: throw ReferenceError if super() already called (ES §12.3.7.1)
      // The parent constructor has already run (side effects like count++ happen),
      // but binding the result to 'this' fails if already bound.
      if (this.s.locals.has("$superCalled")) {
        this.s.loadLocal("$superCalled");
        this.s.w.emit(`call bool ${JSV}::ToBool(${JSV})`);
        const superOk = this.s.w.newLabel("SUPER_OK");
        this.s.w.emit(`brfalse ${superOk}`);
        this.s.w.emit(`ldstr "super() is already called"`);
        this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSReferenceError::.ctor(string)`);
        this.s.w.emit(`throw`);
        this.s.w.emit(`${superOk}:`);
      }

      // Now bind the result to this: the object of a built-in parent (a Map) replaces the one made here
      this.s.loadLocal("$obj");
      this.s.loadLocal("$superResult_tmp");
      this.s.w.emit(`call ${JSOBJ} ${JSRT}::BindSuper(${JSOBJ}, ${JSV})`);
      this.s.storeLocal("$obj");
      this.s.loadLocal("$obj");
      this.s.emitWrapObject();
      this.s.storeLocal("this");
      if (this.s.capturedVars.has("this") && this.s.locals.has("$env")) this.s.syncVarToEnv("this");

      // Set $superCalled = true after successful super() call
      if (this.s.locals.has("$superCalled")) {
        this.s.w.emit(`ldc.i4.1`);
        this.s.w.emit(`call ${JSV} ${JSV}::FromBool(bool)`);
        this.s.storeLocal("$superCalled");
        // Sync to closure env if captured
        if (this.s.capturedVars.has("$superCalled") && this.s.locals.has("$env")) {
          this.s.syncVarToEnv("$superCalled");
        }
      }

      this.s.loadLocal("$obj");
      this.s.emitWrapObject();
      return;
    }

    // === Fast-path recursive call optimization ===
    if (call.callee.kind === "Identifier" && !call.thisArg
        && this.s.currentFunctionName === call.callee.name
        && !call.calleeIsShadowed
        && this.s.currentFastVariant
        && !call.args.some(a => a.kind === "Spread")) {
      for (const arg of call.args) {
        this.emitAsFloat64(arg);
      }
      const paramTypes = call.args.map(() => "float64").join(", ");
      this.s.w.emit(`call float64 ${this.s.currentModuleClass}::${sanitizeName(call.callee.name + "$fast")}(${paramTypes})`);
      return;
    }

    // === Devirtualized direct call for known module-level function declarations ===
    // A parameter or local of the same name, here or in an enclosing function, is what's called
    if (call.callee.kind === "Identifier" && !call.thisArg
        && !call.calleeIsShadowed
        && this.s.functionDeclNames.has(call.callee.name)
        && this.s.moduleVarNames.has(call.callee.name)
        && !GLOBAL_NAMES.has(call.callee.name)
        && !this.s.importBindings.has(call.callee.name)
        && !call.args.some(a => a.kind === "Spread")) {
      if (call.args.length <= 6) {
        // Buffered arg path — avoid JSValue[] allocation
        this.s.w.emit(`ldsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(call.callee.name)}`);
        this.s.emitLoadUndefined();
        for (const arg of call.args) {
          this.emit(arg);
        }
        this.emitCallFuncN(call.args.length);
      } else {
        // Direct static call with array for 7+ args
        this.s.emitLoadUndefined();
        this.emitJSValueArray(call.args);
        this.s.w.emit(`call ${JSV} ${this.s.currentModuleClass}::${sanitizeName(call.callee.name)}(${JSV}, ${JSV}[])`);
      }
      return;
    }

    // The function goes on the stack first, then the receiver, then the arguments
    const callee = call.callee;
    const member = callee.kind === "PropertyAccess" && (!call.thisArg || call.thisArg === callee.object) ? this.namespaceMember(callee.object, callee.property) : null;
    if (member && callee.kind === "PropertyAccess") {
      this.s.w.emit(`call ${member}`);
      this.emit(callee.object);
    } else if (callee.kind === "PropertyAccess" || callee.kind === "ElementAccess") {
      // When thisArg === callee.object (same IR node), it is evaluated once
      const separateThis = call.thisArg && call.thisArg !== callee.object ? call.thisArg : null;
      // An index can hold a call of its own, so only the receiver of a named method can use the local that all calls share
      const receiver = separateThis || callee.kind === "ElementAccess" ? "$receiver_" + this.s.w.newLabel("") : SHARED_RECEIVER;
      if (!this.s.locals.has(receiver)) this.s.addLocal(receiver, JSV);
      if (separateThis) {
        this.emit(separateThis);
        this.s.storeLocal(receiver);
        this.emit(callee.object);
      } else {
        this.emit(callee.object);
        this.s.w.emit(`dup`);
        this.s.storeLocal(receiver);
      }
      if (callee.kind === "PropertyAccess") {
        this.emitPropertyNameLoad(callee.property);
        if (separateThis) {
          this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
        } else {
          this.emitNewCachedSlot();
          this.s.w.emit(`call ${JSV} ${INLINE_CACHE}::GetMethod(${JSV}, string, int32&)`);
        }
      } else {
        this.emit(callee.index);
        this.s.w.emit(`call ${JSV} ${JSV}::GetPropJSV(${JSV}, ${JSV})`);
      }
      this.s.loadLocal(receiver);
    } else if (call.thisArg) {
      const receiver = "$receiver_" + this.s.w.newLabel("");
      this.s.addLocal(receiver, JSV);
      this.emit(call.thisArg);
      this.s.storeLocal(receiver);
      this.emit(callee);
      this.s.loadLocal(receiver);
    } else {
      this.emit(callee);
      this.s.emitLoadUndefined();
    }

    if (call.args.length <= 6 && !call.args.some(a => a.kind === "Spread")) {
      for (const arg of call.args) {
        this.emit(arg);
      }
      // f.call(thisArg, ...): when the method found is Function.prototype.call, the runtime calls f at once
      if (callee.kind === "PropertyAccess" && callee.property === "call" && !member
          && (!call.thisArg || call.thisArg === callee.object) && call.args.length >= 1 && call.args.length <= 5) {
        const types = Array(call.args.length + 2).fill(JSV).join(", ");
        this.s.w.emit(`call ${JSV} ${JSRT}::CallViaCall${call.args.length}(${types})`);
        return;
      }
      this.emitCallFuncN(call.args.length);
      return;
    }

    this.emitJSValueArray(call.args);
    this.s.w.emit(`call ${JSV} ${JSV}::CallFunc(${JSV}, ${JSV}, ${JSV}[])`);
  }

  private emitNew(expr: { callee: IRExpression; args: IRExpression[] }): void {
    // Special: $runtime_regex
    if (expr.callee.kind === "Identifier" && expr.callee.name === "$runtime_regex") {
      this.emit(expr.args[0]);
      this.s.w.emit(`call string ${JSV}::ToStr(${JSV})`);
      if (expr.args.length > 1) {
        this.emit(expr.args[1]);
        this.s.w.emit(`call string ${JSV}::ToStr(${JSV})`);
      } else {
        this.s.w.emit(`ldstr ""`);
      }
      this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSRegExp::.ctor(string, string)`);
      this.s.emitWrapObject();
      return;
    }

    this.emit(expr.callee);

    this.emitJSValueArray(expr.args);

    this.s.emitLoadUndefined();
    this.s.w.emit(`call ${JSV} ${JSV}::ConstructFunc(${JSV}, ${JSV}[], ${JSV})`);
  }

  /** For `ns.name` after `import * as ns`: the method that reads the export, so that no object is needed */
  private namespaceMember(object: IRExpression, property: string): string | null {
    if (object.kind !== "Identifier") return null;
    const { name } = object;
    const binding = this.s.importBindings.get(name);
    // A parameter or local of the same name is what is read, as in emitIdentifier
    if (!binding?.members?.has(property) || this.s.readsClosure.includes(name) || this.s.locals.has(name) || this.s.parameterIndices.has(name)) return null;
    return `${JSV} ${binding.moduleClass}::${sanitizeName("$GetExport$" + property)}()`;
  }

  private emitPropertyAccess(expr: { object: IRExpression; property: string }): void {
    const member = this.namespaceMember(expr.object, expr.property);
    if (member) {
      this.s.w.emit(`call ${member}`);
      return;
    }
    this.emit(expr.object);
    this.emitPropertyNameLoad(expr.property);

    this.emitNewCachedSlot();
    this.s.w.emit(`call ${JSV} ${JSV}::${expr.property === "length" ? "GetLength" : "GetPropCached"}(${JSV}, string, int32&)`);
  }

  private emitAssignment(expr: { op: string; target: IRExpression; value: IRExpression }): void {
    if (expr.op === "=") {
      // Per spec (13.15.2), the LHS reference is evaluated BEFORE the RHS value.
      // For PropertyAccess/ElementAccess targets, pre-evaluate the base object
      // (and index for ElementAccess) into temp locals before evaluating the RHS.
      // The actual PutValue (which may throw TypeError for null/undefined base)
      // happens after both sides are evaluated.
      const target = this.preEvaluateAssignmentTarget(expr.target);
      this.emit(expr.value);
      this.s.w.emit(`dup`);
      this.emitStoreTarget(target);
    } else {
      // Pre-evaluate LHS target base and index into temp locals
      const target = this.preEvaluateAssignmentTarget(expr.target);
      const binaryOp = expr.op.slice(0, -1);
      this.emit(target);
      this.emit(expr.value);
      const runtimeOps: Record<string, string> = {
        "+": "Add", "-": "Subtract", "*": "Multiply", "/": "Divide", "%": "Remainder",
        "**": "Exponentiate", "|": "BitwiseOr", "&": "BitwiseAnd", "^": "BitwiseXor",
        "<<": "LeftShift", ">>": "SignedRightShift", ">>>": "UnsignedRightShift",
      };
      this.s.w.emit(`call ${JSV} ${JSRT}::${runtimeOps[binaryOp]}(${JSV}, ${JSV})`);
      this.s.w.emit(`dup`);
      this.emitStoreTarget(target);
    }
  }

  /**
   * Pre-evaluate the base (and index for ElementAccess) of a member expression
   * assignment target into temp locals, returning a modified target that uses
   * Identifier references to those temps. This ensures correct left-to-right
   * evaluation order per spec: base and key are evaluated before the RHS value.
   */
  preEvaluateAssignmentTarget(target: IRExpression): IRExpression {
    if (target.kind === "PropertyAccess") {
      const baseTmp = "$lhs_base_" + this.s.w.newLabel("");
      if (!this.s.locals.has(baseTmp)) this.s.addLocal(baseTmp, JSV);
      this.emit(target.object);
      this.s.storeLocal(baseTmp);
      return {
        ...target,
        object: { kind: "Identifier", name: baseTmp, binding: "local" as const, strategy: DYNAMIC },
      };
    }
    if (target.kind === "ElementAccess") {
      const baseTmp = "$lhs_base_" + this.s.w.newLabel("");
      if (!this.s.locals.has(baseTmp)) this.s.addLocal(baseTmp, JSV);
      this.emit(target.object);
      this.s.storeLocal(baseTmp);
      const idxTmp = "$lhs_idx_" + this.s.w.newLabel("");
      if (!this.s.locals.has(idxTmp)) this.s.addLocal(idxTmp, JSV);
      this.emit(target.index);
      this.s.storeLocal(idxTmp);
      return {
        ...target,
        object: { kind: "Identifier", name: baseTmp, binding: "local" as const, strategy: DYNAMIC },
        index: { kind: "Identifier", name: idxTmp, binding: "local" as const, strategy: DYNAMIC },
      };
    }
    return target;
  }

  emitStoreTarget(target: IRExpression): void {
    if (target.kind === "Identifier") {
      // const assignment enforcement — throw TypeError
      if (this.s.constLocals.has(target.name)) {
        this.s.w.emit(`pop`);
        this.s.w.emit(`ldstr "Assignment to constant variable."`);
        this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSTypeError::.ctor(string)`);
        this.s.w.emit(`throw`);
        return;
      }
      if (this.s.readsClosure.includes(target.name)) {
        this.emitClosureWrite(target.name);
        return;
      }
      if (this.s.locals.has(target.name)) {
        // Mapped arguments: write to $paramStore (the single source of truth)
        if (this.s.usesMappedArguments && this.s.parameterIndices.has(target.name) && this.s.locals.has("$paramStore")) {
          // Store to $paramStore[i] — this automatically syncs with arguments object
          this.s.storeLocal(target.name); // keep local in sync too
          this.s.loadLocal("$paramStore");
          this.s.w.emit(`ldc.i4 ${this.s.parameterIndices.get(target.name)}`);
          this.s.loadLocal(target.name);
          this.s.w.emit(`stelem ${JSV}`);
        } else {
          if (this.s.staticNumberLocals.has(target.name)) {
            this.s.emitUnboxDouble();
          }
          this.s.storeLocal(target.name);
        }
        if (this.s.capturedVars.has(target.name) && this.s.locals.has("$env")) {
          this.s.loadLocal("$env");
          this.s.w.emit(`ldc.i4 ${this.s.capturedVars.get(target.name)}`);
          this.s.loadLocal(target.name);
          this.s.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
        }
      } else if (this.s.moduleVarNames.has(target.name)) {
        // TDZ check for let/const writes: loading current value to check TDZ before storing
        if (this.s.moduleTDZVars.has(target.name)) {
          this.s.w.emit(`ldsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(target.name)}`);
          this.s.w.emit(`ldstr "${escapeILString(target.name)}"`);
          this.s.w.emit(`call ${JSV} ${JSV}::CheckTDZ(${JSV}, string)`);
          this.s.w.emit(`pop`);
        }
        this.s.w.emit(`stsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(target.name)}`);
      } else {
        // Fallback: write to global scope (variable not captured or declared locally)
        if (this.s.isCurrentFunctionStrict || this.s.isModuleStrict) {
          // Strict mode: assignment to undeclared variable throws ReferenceError
          this.s.w.emit(`pop`); // discard the value
          this.s.w.emit(`ldstr "${escapeILString(target.name)} is not defined"`);
          this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSReferenceError::.ctor(string)`);
          this.s.w.emit(`throw`);
        } else {
          const tmp = "$gstore_" + this.s.w.newLabel("");
          if (!this.s.locals.has(tmp)) this.s.addLocal(tmp, JSV);
          this.s.storeLocal(tmp);
          this.s.w.emit(`call class [TsClr.Runtime]TsClr.Runtime.Environment.Realm [TsClr.Runtime]TsClr.Runtime.Environment.Realm::get_Current()`);
          this.s.w.emit(`callvirt instance class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSObject [TsClr.Runtime]TsClr.Runtime.Environment.Realm::get_GlobalObject()`);
          this.s.w.emit(`call ${JSV} ${JSV}::FromObject(class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSObject)`);
          this.s.w.emit(`ldstr "${escapeILString(target.name)}"`);
          this.s.loadLocal(tmp);
          this.s.w.emit(`call bool ${JSV}::SetProp(${JSV}, string, ${JSV})`);
          this.s.w.emit(`pop`);
        }
      }
    } else if (target.kind === "PropertyAccess") {
      const tmp = "$store_tmp_" + this.s.w.newLabel("");
      if (!this.s.locals.has(tmp)) this.s.addLocal(tmp, JSV);
      this.s.storeLocal(tmp);
      this.emit(target.object);
      this.emitPropertyNameLoad(target.property);
      this.s.loadLocal(tmp);
      if (target.property.startsWith("__priv_")) {
        this.s.emitSetPropNonEnum();
      } else if (this.s.isCurrentFunctionStrict || this.s.isModuleStrict) {
        this.s.emitSetPropStrictAndPop();
      } else {
        this.s.emitSetPropAndPop();
      }
    } else if (target.kind === "ElementAccess") {
      const tmp = "$store_tmp_" + this.s.w.newLabel("");
      if (!this.s.locals.has(tmp)) this.s.addLocal(tmp, JSV);
      this.s.storeLocal(tmp);
      this.emit(target.object);
      const isStrict = this.s.isCurrentFunctionStrict || this.s.isModuleStrict;
      if (this.s.isKnownNumeric(target.index)) {
        this.emitAsFloat64(target.index);
        this.s.w.emit(`conv.i4`);
        this.s.loadLocal(tmp);
        this.s.w.emit(`call void ${JSV}::SetElement(${JSV}, int32, ${JSV})`);
      } else {
        this.emit(target.index);
        this.s.loadLocal(tmp);
        if (isStrict) {
          this.s.emitSetPropJSVStrictAndPop();
        } else {
          this.s.emitSetPropJSVAndPop();
        }
      }
      // Note: mapped arguments reverse sync (arguments[i] → parameter) is not
      // implemented because it interacts with Object.defineProperty on arguments
      // in complex ways that cause regressions.
    }
  }

  private emitConditional(expr: { condition: IRExpression; consequent: IRExpression; alternate: IRExpression }): void {
    const altLabel = this.s.w.newLabel("COND_ALT");
    const endLabel = this.s.w.newLabel("COND_END");

    this.emitCondition(expr.condition);
    this.s.w.emit(`brfalse ${altLabel}`);
    this.emit(expr.consequent);
    this.s.w.emit(`br ${endLabel}`);
    this.s.w.emit(`${altLabel}:`);
    this.emit(expr.alternate);
    this.s.w.emit(`${endLabel}:`);
  }

  private emitLogical(expr: { op: "&&" | "||" | "??"; left: IRExpression; right: IRExpression }): void {
    const shortCircuit = this.s.w.newLabel("SHORT");

    this.emit(expr.left);
    this.s.w.emit(`dup`);

    if (expr.op === "&&") {
      this.s.emitToBoolean();
      this.s.w.emit(`brfalse ${shortCircuit}`);
    } else if (expr.op === "||") {
      this.s.emitToBoolean();
      this.s.w.emit(`brtrue ${shortCircuit}`);
    } else { // ??
      this.s.w.emit(`call bool ${JSV}::get_IsNullOrUndefined(${JSV})`);
      this.s.w.emit(`brfalse ${shortCircuit}`);
    }

    this.s.w.emit(`pop`);
    this.emit(expr.right);
    this.s.w.emit(`${shortCircuit}:`);
  }

  private emitObjectLiteral(expr: { properties: Array<{ key: string | IRExpression; value: IRExpression; isComputed: boolean; isSpread: boolean; isPrototype?: boolean; computedKey?: IRExpression | null }> }): void {
    // Count non-spread, non-accessor properties for capacity hint
    const propCount = expr.properties.filter(p => !p.isSpread && typeof p.key === "string"
        && !((p.key as string).startsWith("$getter$") || (p.key as string).startsWith("$setter$"))).length;

    if (propCount > 0) {
      this.s.emitCreateObject(propCount);
    } else {
      this.s.emitCreateObject();
    }

    // In the order of the source: a later property replaces an earlier one of the same name, accessor or not
    for (const prop of expr.properties) {
      if (typeof prop.key === "string" && /^\$[gs]etter\$/.test(prop.key)) {
        this.emitLiteralAccessor(prop.key, prop);
        continue;
      }
      if (prop.isSpread) {
        this.s.w.emit(`dup`);
        this.emit(prop.value);
        this.s.w.emit(`call void ${JSRT}::CopyProperties(${JSOBJ}, ${JSV})`);
        continue;
      }
      if (prop.isPrototype) {
        this.s.w.emit(`dup`);
        this.emit(prop.value);
        this.s.w.emit(`call void ${JSRT}::SetLiteralPrototype(${JSOBJ}, ${JSV})`);
        continue;
      }
      // For complex property values (calls, nested objects), emit to a temp
      // local first to avoid deep stack nesting that causes InvalidProgramException.
      const needsTemp = prop.value.kind === "Call" || prop.value.kind === "New"
        || prop.value.kind === "ObjectLiteral" || prop.value.kind === "ArrayLiteral";
      if (needsTemp) {
        const tmpVal = "$objprop_" + this.s.w.newLabel("");
        if (!this.s.locals.has(tmpVal)) this.s.addLocal(tmpVal, JSV);
        const tmpKey = typeof prop.key === "string" ? null : "$objkey_" + this.s.w.newLabel("");
        if (tmpKey) { // the name is evaluated before the value
          this.s.addLocal(tmpKey, JSV);
          this.emit(prop.key as IRExpression);
          this.s.w.emit(`call ${JSV} ${JSRT}::ToPropertyKey(${JSV})`);
          this.s.storeLocal(tmpKey);
        }
        this.emit(prop.value);
        this.s.storeLocal(tmpVal);
        this.s.w.emit(`dup`);
        if (typeof prop.key === "string") {
          this.emitPropertyNameLoad(prop.key);
          this.s.loadLocal(tmpVal);
          this.s.emitCreateDataProperty();
        } else {
          this.s.emitWrapObject();
          this.s.loadLocal(tmpKey!);
          this.s.loadLocal(tmpVal);
          this.s.w.emit(`call void ${JSRT}::CreateDataProperty(${JSV}, ${JSV}, ${JSV})`);
        }
      } else {
        this.s.w.emit(`dup`);
        if (typeof prop.key === "string") {
          this.emitPropertyNameLoad(prop.key);
          this.emit(prop.value);
          this.s.emitCreateDataProperty();
        } else {
          this.s.emitWrapObject();
          this.emit(prop.key);
          this.emit(prop.value);
          this.s.w.emit(`call void ${JSRT}::CreateDataProperty(${JSV}, ${JSV}, ${JSV})`);
        }
      }
    }

    // Wrap the final JSObject to JSValue
    this.s.emitWrapObject();
  }

  /** A getter or setter of an object literal, which joins the other half of the same name if that is there already */
  private emitLiteralAccessor(key: string, prop: { value: IRExpression; isComputed: boolean; computedKey?: IRExpression | null }): void {
    this.s.w.emit(`dup`);
    this.s.emitWrapObject();
    const computed = prop.isComputed && prop.computedKey;
    if (computed) this.emit(computed);
    else this.s.w.emit(`ldstr "${escapeILString(key.slice("$getter$".length))}"`);
    const isGetter = key.startsWith("$getter$");
    if (!isGetter) this.s.emitLoadUndefined();
    this.emit(prop.value);
    if (isGetter) this.s.emitLoadUndefined();
    this.s.w.emit(computed
      ? `call void ${JSRT}::DefineAccessorJSV(${JSV}, ${JSV}, ${JSV}, ${JSV})`
      : `call void ${JSRT}::DefineAccessor(${JSV}, string, ${JSV}, ${JSV})`);
  }

  private emitInitializedCheck(variable: IRExpression, name: IRExpression): void {
    this.emit(variable);
    this.s.w.emit(`ldstr "${escapeILString(String((name as Extract<IRExpression, { kind: "Literal" }>).value))}"`);
    this.s.w.emit(`call ${JSV} ${JSV}::CheckTDZ(${JSV}, string)`);
  }

  private emitArrayLiteral(expr: { elements: (IRExpression | null)[] }): void {
    const hasSpread = expr.elements.some(e => e && e.kind === "Spread");

    // A gap ([1, , 3]) is an index without an element, which is not the same as one that holds undefined
    const hasGap = expr.elements.some(e => !e);

    if (!hasSpread && !hasGap) {
      // Optimized path: build a JSValue[] that Realm.CreateArrayOwning keeps
      const arrTmp = "$arr_" + this.s.w.newLabel("");
      this.s.addLocal(arrTmp, `${JSV}[]`);

      this.s.w.emit(`ldc.i4 ${expr.elements.length}`);
      this.s.emitNewJSValueArray();
      this.s.storeLocal(arrTmp);

      for (let i = 0; i < expr.elements.length; i++) {
        this.s.loadLocal(arrTmp);
        this.s.w.emit(`ldc.i4 ${i}`);
        this.emit(expr.elements[i]!);
        this.s.w.emit(`stelem ${JSV}`);
      }

      this.s.emitRealmCurrent();
      this.s.loadLocal(arrTmp);
      this.s.emitCreateArrayFromElements();
      this.s.emitWrapObject();
      return;
    }

    // Arrays with spread elements or gaps: element by element
    this.s.emitCreateArray();

    for (const elem of expr.elements) {
      this.s.w.emit(`dup`);
      if (elem && elem.kind === "Spread") {
        this.emit(elem.argument);
        this.s.w.emit(`call void ${JSRT}::SpreadIntoArray(${JSARR}, ${JSV})`);
      } else if (elem) {
        this.emit(elem);
        this.s.emitArrayPush();
      } else {
        this.s.w.emit(`callvirt instance void ${JSARR}::PushHole()`);
      }
    }

    // Wrap the final JSArray to JSValue
    this.s.emitWrapObject();
  }

  private emitFunctionExpression(expr: { name: string | null; params: IRParam[]; body: IRStatement[]; isArrow: boolean; isGenerator?: boolean; isAsync?: boolean; isStrict?: boolean; closureCaptures: string[] }): void {
    const lambdaName = `$lambda_${methodLabel(expr.name ?? "")}_${this.s.functionCounter++}`;

    // Build closure slot map for this lambda
    let lambdaSlotMap: Map<string, number> | undefined;
    if (expr.closureCaptures && expr.closureCaptures.length > 0) {
      lambdaSlotMap = new Map();
      for (const name of expr.closureCaptures) {
        if (this.s.capturedVars.has(name)) {
          lambdaSlotMap.set(name, this.s.capturedVars.get(name)!);
        }
      }
    }

    this.s.pendingFunctions.push({
      name: lambdaName,
      decl: {
        kind: "FunctionDecl",
        name: lambdaName,
        params: expr.params,
        body: expr.body,
        isArrow: expr.isArrow,
        isGenerator: !!expr.isGenerator, isAsync: !!expr.isAsync, isStrict: expr.isStrict,
        closureCaptures: expr.closureCaptures || [],
        strategy: DYNAMIC,
      },
      closureSlotMap: lambdaSlotMap,
    });

    const hasClosure = expr.closureCaptures && expr.closureCaptures.length > 0 && this.s.capturedVars.size > 0;

    this.s.emitSharedDelegate(`${this.s.currentModuleClass}::${sanitizeName(lambdaName)}`);
    this.s.w.emit(`ldstr "${escapeILString(expr.name ?? "")}"`);
    this.s.w.emit(`ldc.i4 ${expectedArgumentCount(expr.params)}`);
    this.s.emitNewJSFunctionFromStack();
    this.s.emitCalleeFlag(this.s.pendingDecl(lambdaName));

    // Mark arrow functions as non-constructable
    if (expr.isArrow) {
      this.s.emitMarkArrow();
    }

    // Mark generator functions as non-constructable
    if (expr.isGenerator) this.s.emitMarkGenerator(!!expr.isAsync);

    if (hasClosure) {
      this.s.w.emit(`dup`);
      this.s.loadLocal("$env");
      this.s.w.emit(`callvirt instance void ${JSFN}::set_ClosureEnv(${CLOSURE_ENV})`);
    }

    // Wrap JSFunction to JSValue
    this.s.emitWrapObject();
  }

  private emitTemplateLiteral(expr: { quasis: string[]; expressions: IRExpression[]; strategy?: any }): void {
    this.s.w.emit(`ldstr "${escapeILString(expr.quasis[0])}"`);
    for (let i = 0; i < expr.expressions.length; i++) {
      this.emit(expr.expressions[i]);
      this.s.w.emit(`call string ${JSV}::ToStr(${JSV})`);
      this.s.w.emit(`call string ${SYS_STRING}::Concat(string, string)`);
      if (expr.quasis[i + 1]) {
        this.s.w.emit(`ldstr "${escapeILString(expr.quasis[i + 1])}"`);
        this.s.w.emit(`call string ${SYS_STRING}::Concat(string, string)`);
      }
    }
    if (expr.strategy?.mode !== "static") {
      this.s.emitBoxString();
    }
  }

  /** Emit a JSValue[] from expressions. Array left on stack. */
  emitJSValueArray(exprs: IRExpression[]): void {
    // With a spread the length is only known at run time, so collect into an array
    if (exprs.some(e => e.kind === "Spread")) {
      this.s.emitCreateArray();
      for (const expr of exprs) {
        this.s.w.emit(`dup`);
        if (expr.kind === "Spread") {
          this.emit(expr.argument);
          this.s.w.emit(`call void ${JSRT}::SpreadIntoArray(${JSARR}, ${JSV})`);
        } else {
          this.emit(expr);
          this.s.emitArrayPush();
        }
      }
      this.s.w.emit(`call ${JSV}[] ${JSRT}::ArrayToArgs(${JSARR})`);
      return;
    }
    this.s.w.emit(`ldc.i4 ${exprs.length}`);
    this.s.emitNewJSValueArray();
    for (let i = 0; i < exprs.length; i++) {
      this.s.w.emit(`dup`);
      this.s.w.emit(`ldc.i4 ${i}`);
      this.emit(exprs[i]);
      this.s.w.emit(`stelem ${JSV}`);
    }
  }

  /** Emit a CallFuncN call. Stack must have [func, thisArg] already. */
  emitCallFuncN(argCount: number): void {
    const callNames = ["CallFunc0", "CallFunc1", "CallFunc2", "CallFunc3", "CallFunc4", "CallFunc5", "CallFunc6"];
    const params = [JSV, JSV, ...Array(argCount).fill(JSV)].join(", ");
    this.s.w.emit(`call ${JSV} ${JSV}::${callNames[argCount]}(${params})`);
  }

  // === Static/dynamic boundary conversion ===

  /** Emit expression and ensure the result is a raw float64 on the stack */
  emitAsFloat64(expr: IRExpression): void {
    if (this.s.currentFastVariant) {
      this.emitRaw(expr);
      return;
    }
    if (this.s.isEffectivelyFloat64(expr)) {
      this.emitRaw(expr);
      return;
    }
    this.emit(expr);
    this.s.emitUnboxDouble();
  }

  /** Emit expression and ensure the result is a raw string on the stack */
  emitAsString(expr: IRExpression): void {
    if (expr.strategy?.mode === "static" && expr.strategy.clrType === "string") {
      this.emitRaw(expr);
    } else {
      this.emit(expr);
      this.s.w.emit(`call string ${JSV}::ToStr(${JSV})`);
    }
  }

  /** Emit expression and ensure the result is a JSValue on the stack */
  emitAsJSValue(expr: IRExpression): void {
    this.emit(expr);
  }
}
