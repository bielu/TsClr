/**
 * Shared mutable state for all emitter handlers.
 * This is the single source of truth for locals, closures, flags, and the IL writer.
 */

import { ILWriter, escapeILString, sanitizeName } from "./il-writer";
import { JSV, JSOBJ, JSARR, REALM, CLOSURE_ENV, FUNC3, JSFN } from "./constants";
import type { IRExpression, IRFunctionDecl, IRStatement } from "../ir/nodes";
import { fieldValues } from "../ir/nodes";

export class EmitState {
  // === Core / IL Writer ===
  w: ILWriter = new ILWriter();
  assemblyName: string;
  modules: any[] = []; // IRModule[]

  // === Module Context ===
  currentModuleClass = "";
  moduleVarNames = new Set<string>();
  /** Classes declared in the module being emitted; only these have a $new_ method */
  moduleClassNames = new Set<string>();
  /** Modules that are in another assembly, see CompileOptions.linked */
  linked: { assemblyName: string; modules: ReadonlySet<string> } | undefined;
  /** Module-level let/const names that need TDZ checks on read */
  moduleTDZVars = new Set<string>();
  /** Names that are function declarations (safe to devirtualize calls to) */
  functionDeclNames = new Set<string>();
  /** Maps method names to "file:line" source locations for runtime stack traces */
  sourceMap = new Map<string, string>();
  /** member: the export is read from module.exports, since the module is CommonJS */
  importBindings = new Map<string, { moduleClass: string; exportName: string; member?: string; isNative?: boolean; source?: string; /** What the module of `import * as ns` exports */ members?: Set<string> }>();
  isInModuleInit = false;
  isModuleStrict = false;
  /** Linked `require()` targets of the module being emitted */
  requireTargets = new Map<string, { moduleClass: string; commonJs: boolean }>();
  /** Maps raw module file names/paths to fully qualified class names */
  moduleNameLookup = new Map<string, string>();
  /** Maps absolute file path (without extension) → class name for precise resolution */
  moduleFileMap = new Map<string, string>();

  // === Function State ===
  isCurrentFunctionStrict = false;
  functionCounter = 0;
  pendingFunctions: { name: string; decl: IRFunctionDecl; closureSlotMap?: Map<string, number> }[] = [];
  currentFunctionName: string | null = null;
  currentFastVariant = false;
  allowFloat64Promotion = false;
  /** Set to true for async/generator functions to disable float64 promotion */
  disableFloat64Promotion = false;
  /** In a method that .NET suspends, at an await or yield: the class of what its caller got, a promise or a generator */
  suspendedResultClass: string | null = null;

  // === Parameter / Arguments State ===
  /** Parameter name → index mapping for mapped arguments sync (non-strict only) */
  parameterIndices = new Map<string, number>();
  /** Whether the current function uses mapped arguments ($paramStore) */
  usesMappedArguments = false;
  /** Parameter names that are currently in TDZ (during default value evaluation) */
  paramTDZVars = new Set<string>();

  // === Local Variable Tracking ===
  constLocals = new Set<string>();
  locals = new Map<string, number>();
  localCount = 0;
  currentLocals: string[] = [];
  currentMaxStack = 16;
  staticNumberLocals = new Set<string>();

  // === Closure State ===
  capturedVars = new Map<string, number>();
  readsClosure: string[] = [];
  closureSlotMap = new Map<string, number>();
  pendingClosureSlotMap: Map<string, number> | undefined;

  // === Loop State (for/while/break/continue) ===
  loopBreakStack: string[] = [];
  loopContinueStack: string[] = [];
  labeledLoops = new Map<string, { breakLabel: string; continueLabel: string }>();

  // === Try/Catch/Finally State ===
  tryDepth = 0;
  finallyDepth = 0;
  inFinallyRewrite = false; // When true, returns in try body should also set $hasPendingReturn
  returnLabel: string | null = null;

  // === Class State ===
  currentSuperClassName: string | null = null;

  // === Inline Cache / Property Constants ===
  cachedSlotCount = 0;
  deferredStaticFields: string[] = [];
  sharedDelegateCount = 0;

  /** Resolve an import specifier relative to the importing module's file path */
  resolveModuleClass(specifier: string, parentFileName: string | undefined): string | undefined {
    // 1. Try direct lookup (for absolute paths, module names)
    const direct = this.moduleNameLookup.get(specifier);
    if (direct) return direct;

    // 2. For relative specifiers, resolve against the parent's directory
    if (parentFileName && (specifier.startsWith("./") || specifier.startsWith("../"))) {
      const path = require("path");
      const parentDir = path.dirname(parentFileName);
      const resolved = path.resolve(parentDir, specifier).replace(/\.(ts|js|tsx|jsx)$/, "");
      const fromFileMap = this.moduleFileMap.get(resolved);
      if (fromFileMap) return fromFileMap;
      // Try with normalized slashes
      const normalized = resolved.replace(/\\/g, "/");
      const fromNormalized = this.moduleFileMap.get(normalized);
      if (fromNormalized) return fromNormalized;
    }

    // 3. Fallback: strip prefixes and try basename/partial match
    const stripped = specifier.replace(/^\.\//, "").replace(/\.\.\//g, "").replace(/\.(ts|js|tsx|jsx)$/, "");
    return this.moduleNameLookup.get(stripped)
        ?? this.moduleNameLookup.get(stripped.split("/").pop()!);
  }

  // === Cross-handler References (set by orchestrator after construction) ===
  statements!: StatementHandler;
  expressions!: ExpressionHandler;
  functions!: FunctionHandler;

  /** Initialise modules in the order given instead of sorting them */
  keepModuleOrder = false;

  constructor(assemblyName: string) {
    this.assemblyName = assemblyName;
  }

  // === Local management ===

  addLocal(name: string, type: string): number {
    const idx = this.localCount++;
    this.locals.set(name, idx);
    this.currentLocals.push(type);
    return idx;
  }

  loadLocal(name: string): void {
    const idx = this.locals.get(name);
    if (idx === undefined) throw new Error(`Unknown local: ${name}`);
    this.w.emit(`ldloc ${idx}`);
  }

  storeLocal(name: string): void {
    const idx = this.locals.get(name);
    if (idx === undefined) throw new Error(`Unknown local: ${name}`);
    this.w.emit(`stloc ${idx}`);
  }

  resetLocals(): void {
    this.locals = new Map();
    this.localCount = 0;
    this.currentLocals = [];
    this.staticNumberLocals = new Set();
  }

  emitToBoolean(): void {
    this.w.emit(`call bool ${JSV}::ToBool(${JSV})`);
  }

  /** Wrap a JSObject (class) on the stack into a JSValue (valuetype) */
  emitWrapObject(): void {
    this.w.emit(`call ${JSV} ${JSV}::FromObject(${JSOBJ})`);
  }

  /** Wrap a JSArray (class) on the stack into a JSValue (valuetype) */
  emitWrapArray(): void {
    this.w.emit(`call ${JSV} ${JSV}::FromObject(${JSOBJ})`);
  }

  /** Load JSValue.Undefined onto the stack */
  emitLoadUndefined(): void {
    this.w.emit(`ldsfld ${JSV} ${JSV}::Undefined`);
  }

  /** Load JSValue.Null onto the stack */
  emitLoadNull(): void {
    this.w.emit(`ldsfld ${JSV} ${JSV}::Null`);
  }

  /** Load JSValue.True onto the stack */
  emitLoadTrue(): void {
    this.w.emit(`ldsfld ${JSV} ${JSV}::True`);
  }

  /** Load JSValue.False onto the stack */
  emitLoadFalse(): void {
    this.w.emit(`ldsfld ${JSV} ${JSV}::False`);
  }

  /** Push Realm.Current onto stack */
  emitRealmCurrent(): void {
    this.w.emit(`call class ${REALM} ${REALM}::get_Current()`);
  }

  /** Realm.Current.CreateObject() — leaves JSObject on stack */
  emitCreateObject(capacity?: number): void {
    this.emitRealmCurrent();
    if (capacity !== undefined && capacity > 0) {
      this.w.emit(`ldc.i4 ${capacity}`);
      this.w.emit(`callvirt instance ${JSOBJ} ${REALM}::CreateObject(int32)`);
    } else {
      this.w.emit(`callvirt instance ${JSOBJ} ${REALM}::CreateObject()`);
    }
  }

  /** Realm.Current.CreateArray() — leaves JSArray on stack */
  emitCreateArray(): void {
    this.emitRealmCurrent();
    this.w.emit(`callvirt instance ${JSARR} ${REALM}::CreateArray()`);
  }

  /** Realm.Current.CreateArrayOwning(JSValue[]) — leaves JSArray on stack, expects a new JSValue[] on stack, which it keeps */
  emitCreateArrayFromElements(): void {
    this.w.emit(`callvirt instance ${JSARR} ${REALM}::CreateArrayOwning(${JSV}[])`);
  }

  /** Box a float64 on stack to JSValue via FromDouble */
  emitBoxDouble(): void {
    this.w.emit(`call ${JSV} ${JSV}::FromDouble(float64)`);
  }

  /** Box a string on stack to JSValue via FromString */
  emitBoxString(): void {
    this.w.emit(`call ${JSV} ${JSV}::FromString(string)`);
  }

  /** Box a bool (int32) on stack to JSValue via FromBool */
  emitBoxBool(): void {
    this.w.emit(`call ${JSV} ${JSV}::FromBool(bool)`);
  }

  /** Unbox JSValue to float64 via ToNum */
  emitUnboxDouble(): void {
    this.w.emit(`call float64 ${JSV}::ToNum(${JSV})`);
  }

  /** Unbox JSValue to string via ToStr */
  emitUnboxString(): void {
    this.w.emit(`call string ${JSV}::ToStr(${JSV})`);
  }

  /** Call SetProp(JSValue, string, JSValue) and pop the bool result. */
  emitSetPropAndPop(): void {
    this.w.emit(`call bool ${JSV}::SetProp(${JSV}, string, ${JSV})`);
    this.w.emit(`pop`);
  }

  /** A property of an object literal — stack: [JSObject, name, value] */
  emitCreateDataProperty(): void {
    this.w.emit(`callvirt instance void ${JSOBJ}::CreateDataProperty(string, ${JSV})`);
  }

  /** Strict mode SetProp — throws TypeError on failure. Used for user assignment expressions. */
  emitSetPropStrictAndPop(): void {
    this.w.emit(`call bool ${JSV}::SetPropStrict(${JSV}, string, ${JSV})`);
    this.w.emit(`pop`);
  }

  /** SetProp as non-enumerable (for class prototype methods) — stack: [obj, name, value] */
  emitSetPropNonEnum(): void {
    this.w.emit(`call void ${JSV}::SetPropNonEnum(${JSV}, string, ${JSV})`);
  }

  /** Call SetPropNonEnumJSV(JSValue, JSValue, JSValue) for computed class methods */
  emitSetPropNonEnumJSV(): void {
    this.w.emit(`call void ${JSV}::SetPropNonEnumJSV(${JSV}, ${JSV}, ${JSV})`);
  }

  /** Call SetPropJSV(JSValue, JSValue, JSValue) and pop the bool result */
  emitSetPropJSVAndPop(): void {
    this.w.emit(`call bool ${JSV}::SetPropJSV(${JSV}, ${JSV}, ${JSV})`);
    this.w.emit(`pop`);
  }

  /** Strict mode SetPropJSV — throws TypeError on failure. Used for user assignment expressions. */
  emitSetPropJSVStrictAndPop(): void {
    this.w.emit(`call bool ${JSV}::SetPropJSVStrict(${JSV}, ${JSV}, ${JSV})`);
    this.w.emit(`pop`);
  }

  /** Push a value onto a JSArray on the stack (dup array first) */
  emitArrayPush(): void {
    this.w.emit(`callvirt instance void ${JSARR}::Push(${JSV})`);
  }

  /** Emit SetPrototype on a JSObject. Stack must have [obj, protoValue]. */
  emitSetPrototype(): void {
    this.w.emit(`callvirt instance void ${JSOBJ}::SetPrototype(${JSV})`);
  }

  /** Emit newobj JSFunction(Func3, string, int32). Stack must have [func3, name, length]. */
  emitNewJSFunctionFromStack(): void {
    this.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSFunction::.ctor(${FUNC3}, string, int32)`);
  }

  /**
   * After the JSFunction of a compiled function is made, with it on the stack: marks it as one that reads JSFunction.CurrentCallee,
   * when its arguments object has a callee (see readsCallee). Generator functions are marked when they become generators.
   */
  emitCalleeFlag(fn: IRFunctionDecl | undefined): void {
    if (!fn || !readsCallee(fn)) return;
    this.w.emit(`dup`);
    this.w.emit(`ldc.i4.1`);
    this.w.emit(`callvirt instance void ${JSFN}::set_NeedsCallee(bool)`);
  }

  /** The function a lambda that was just queued is written from */
  pendingDecl(name: string): IRFunctionDecl | undefined {
    for (let i = this.pendingFunctions.length - 1; i >= 0; i--) if (this.pendingFunctions[i].name === name) return this.pendingFunctions[i].decl;
    return undefined;
  }

  /** Mark the JSFunction on top of stack as a generator function (non-constructable, with the prototype of its kind) */
  emitMarkGenerator(isAsync: boolean): void {
    this.w.emit(`dup`);
    this.w.emit(`ldc.i4.1`);
    this.w.emit(`callvirt instance void ${JSFN}::set_IsGenerator(bool)`);
    if (!isAsync) return;
    this.w.emit(`dup`);
    this.w.emit(`callvirt instance void ${JSFN}::MarkAsyncGenerator()`);
  }

  /** Mark the JSFunction on top of stack as an arrow function (non-constructable) and bind this */
  emitMarkArrow(): void {
    this.w.emit(`dup`);
    this.w.emit(`ldc.i4.1`);
    this.w.emit(`callvirt instance void ${JSFN}::set_IsArrow(bool)`);
    // Bind lexical `this` for arrow functions
    this.w.emit(`dup`);
    if (this.locals.has("this")) {
      this.loadLocal("this");
    } else if (this.isInModuleInit) {
      // Module-level: this is globalThis
      this.emitRealmCurrent();
      this.w.emit(`callvirt instance class [TsClr.Runtime]TsClr.Runtime.CilBinding.JSObject [TsClr.Runtime]TsClr.Runtime.Environment.Realm::get_GlobalObject()`);
      this.emitWrapObject();
    } else {
      this.w.emit(`ldarg.0`);
    }
    this.w.emit(`newobj instance void valuetype [System.Runtime]System.Nullable\`1<${JSV}>::.ctor(!0)`);
    this.w.emit(`callvirt instance void ${JSFN}::set_BoundThisValue(valuetype [System.Runtime]System.Nullable\`1<${JSV}>)`);
  }

  /** Emit newarr JSValue. Stack must have count (int32). */
  emitNewJSValueArray(): void {
    this.w.emit(`newarr [TsClr.Runtime]TsClr.Runtime.CilBinding.JSValue`);
  }

  syncVarToEnv(name: string): void {
    this.loadLocal("$env");
    this.w.emit(`ldc.i4 ${this.capturedVars.get(name)}`);
    this.loadLocal(name);
    this.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
  }

  // === Type Promotion Helpers ===

  canPromoteToFloat64(name: string, strategy: any): boolean {
    return !this.disableFloat64Promotion
      && strategy?.mode === "static"
      && strategy?.clrType === "float64"
      && !this.moduleVarNames.has(name)
      && !this.capturedVars.has(name)
      && !this.locals.has(name);
  }

  isEffectivelyFloat64(expr: IRExpression): boolean {
    if (expr.kind === "Literal" && expr.strategy?.mode === "static" && expr.strategy.clrType === "float64") return true;
    if (expr.kind === "BinaryOp" && expr.strategy?.mode === "static" && expr.strategy.clrType === "float64") return true;
    if (expr.kind === "UnaryOp" && expr.strategy?.mode === "static" && expr.strategy.clrType === "float64") return true;
    if (expr.kind === "Identifier" && this.staticNumberLocals.has((expr as any).name)) return true;
    return false;
  }

  /** Check if an expression is known to be numeric (stored as JSValue but guaranteed number type) */
  isKnownNumeric(expr: IRExpression): boolean {
    if (this.isEffectivelyFloat64(expr)) return true;
    if (expr.strategy?.mode === "static" && expr.strategy.clrType === "float64") return true;
    return false;
  }

  /**
   * Create a JSFunction from a module-level static method.
   * Emits: ldnull, ldftn, newobj Func3, ldstr name, ldc.i4 length, newobj JSFunction
   * Leaves JSFunction (as JSObject) on stack.
   */
  emitCreateJSFunction(moduleClass: string, methodName: string, jsName: string, paramCount: number): void {
    this.emitSharedDelegate(`${moduleClass}::${sanitizeName(methodName)}`);
    this.w.emit(`ldstr "${escapeILString(jsName)}"`);
    this.w.emit(`ldc.i4 ${paramCount}`);
    this.emitNewJSFunctionFromStack();
  }

  /**
   * The delegate of a static method, made once and kept in a static field: every function object made from that method
   * shares it, instead of a new delegate each time a closure is made. A delegate cannot be changed, so sharing it is safe.
   */
  emitSharedDelegate(method: string): void {
    const field = `'$fn_${this.sharedDelegateCount++}'`;
    this.deferredStaticFields.push(`.field private static ${FUNC3} ${field}`);
    const made = this.w.newLabel("FN_MADE");
    this.w.emit(`ldsfld ${FUNC3} ${this.currentModuleClass}::${field}`);
    this.w.emit(`dup`);
    this.w.emit(`brtrue ${made}`);
    this.w.emit(`pop`);
    this.w.emit(`ldnull`);
    this.w.emit(`ldftn ${JSV} ${method}(${JSV}, ${JSV}[])`);
    this.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
    this.w.emit(`dup`);
    this.w.emit(`stsfld ${FUNC3} ${this.currentModuleClass}::${field}`);
    this.w.emit(`${made}:`);
  }

  /**
   * Execute a block of emission with a deferred body writer.
   * Handles the save-parent-writer / create-body-writer / restore / write-header pattern.
   */
  emitWithDeferredBody(emitBody: () => void): { bodyLines: string[] } {
    const parentWriter = this.w;
    const bodyWriter = new ILWriter();
    this.w = bodyWriter;
    // A method is not inside the try statements of the one written before or around it, and has a return label of its own
    const { tryDepth, finallyDepth, inFinallyRewrite, returnLabel } = this;
    Object.assign(this, { tryDepth: 0, finallyDepth: 0, inFinallyRewrite: false, returnLabel: null });
    emitBody();
    Object.assign(this, { tryDepth, finallyDepth, inFinallyRewrite, returnLabel });
    this.w = parentWriter;
    return { bodyLines: bodyWriter.toString().split("\n").filter(l => l.length > 0) };
  }

  /** Where a return inside a try statement, which has to use leave, goes */
  emitReturnLabel(): void {
    if (!this.returnLabel) return;
    this.w.emit(`${this.returnLabel}:`);
    this.loadLocal("$retval");
    this.w.emit(`ret`);
  }

  /**
   * An upper bound on the evaluation stack of a method: no more values can be on it
   * than there are instructions that push one.
   */
  stackBound(bodyLines: string[]): number {
    const pushes = bodyLines.filter(l => /^\s*(ld|dup|newobj|newarr|call)/.test(l)).length;
    return Math.min(65535, Math.max(this.currentMaxStack, pushes));
  }

  /**
   * Write a CIL method with header and deferred body lines.
   */
  emitMethodWithBody(signature: string, bodyLines: string[]): void {
    const sigLines = signature.split("\n");
    for (const line of sigLines) {
      this.w.emit(line);
    }
    this.w.emit(`{`);
    this.w.indent();
    this.w.emit(`.maxstack ${this.stackBound(bodyLines)}`);
    if (this.currentLocals.length > 0) {
      const decls = this.currentLocals.map((t, i) => `${t} V_${i}`).join(", ");
      this.w.emit(`.locals init (${decls})`);
    }
    this.w.emitBlank();
    for (const line of bodyLines) {
      this.w.emit(line);
    }
    this.w.dedent();
    this.w.emit(`}`);
    this.w.emitBlank();
  }

  /**
   * Extract a parameter from args array with bounds check and optional default value.
   * Emits the standard ldarg.1/ldlen/bgt/ldelem pattern.
   */
  emitExtractParam(index: number, defaultValue: IRExpression | undefined, expressions: ExpressionHandler): void {
    this.w.emit(`ldarg.1`);
    this.w.emit(`ldlen`);
    this.w.emit(`conv.i4`);
    this.w.emit(`ldc.i4 ${index}`);
    const hasArg = this.w.newLabel("HAS_ARG");
    const endArg = this.w.newLabel("END_ARG");
    this.w.emit(`bgt ${hasArg}`);
    this.emitLoadUndefined();
    if (defaultValue) {
      this.w.emit(`pop`);
      expressions.emit(defaultValue);
    }
    this.w.emit(`br ${endArg}`);
    this.w.emit(`${hasArg}:`);
    this.w.emit(`ldarg.1`);
    this.w.emit(`ldc.i4 ${index}`);
    this.w.emit(`ldelem ${JSV}`);
    if (defaultValue) {
      this.w.emit(`dup`);
      this.w.emit(`call bool ${JSV}::get_IsUndefined(${JSV})`);
      const notUndef = this.w.newLabel("NOT_UNDEF");
      this.w.emit(`brfalse ${notUndef}`);
      this.w.emit(`pop`);
      expressions.emit(defaultValue);
      this.w.emit(`${notUndef}:`);
    }
    this.w.emit(`${endArg}:`);
  }

  prescanLocals(stmts: IRStatement[]): void {
    for (const stmt of stmts) {
      if (!stmt) continue;
      if (stmt.kind === "VarDecl") {
        if (stmt.blockScoped) continue; // block-scoped vars get locals on-demand in emitVarDecl
        // Module vars get static fields in module init, but inside functions they need locals
        if (this.moduleVarNames.has(stmt.name) && this.isInModuleInit) continue;
        if (this.canPromoteToFloat64(stmt.name, stmt.strategy) && stmt.init) continue;
        if (!this.locals.has(stmt.name)) this.addLocal(stmt.name, JSV);
      } else if (stmt.kind === "Block") {
        this.prescanLocals(stmt.body);
      } else if (stmt.kind === "If") {
        this.prescanLocals([stmt.then]);
        if (stmt.else_) this.prescanLocals([stmt.else_]);
      } else if (stmt.kind === "For") {
        if (stmt.init) this.prescanLocals([stmt.init]);
        if (stmt.body) this.prescanLocals([stmt.body]);
      } else if (stmt.kind === "While" || stmt.kind === "DoWhile") {
        if ((stmt as any).body) this.prescanLocals([(stmt as any).body]);
      } else if (stmt.kind === "TryCatchFinally") {
        if (stmt.catchParam && !this.locals.has(stmt.catchParam)) this.addLocal(stmt.catchParam, JSV);
        if (stmt.tryBlock) this.prescanLocals(stmt.tryBlock);
        if (stmt.catchBlock) this.prescanLocals(stmt.catchBlock);
        if (stmt.finallyBlock) this.prescanLocals(stmt.finallyBlock);
      } else if (stmt.kind === "ForOf" && stmt.variable) {
        if (!this.locals.has(stmt.variable) && !(this.moduleVarNames.has(stmt.variable) && this.isInModuleInit)) this.addLocal(stmt.variable, JSV);
        if (stmt.body) this.prescanLocals([stmt.body]);
      } else if (stmt.kind === "FunctionDecl") {
        if (!this.locals.has(stmt.name)) this.addLocal(stmt.name, JSV);
      } else if (stmt.kind === "ClassDecl") {
        if (!this.locals.has(stmt.name)) this.addLocal(stmt.name, JSV);
      }
    }
  }

  /**
   * Whether the $fast variant, which keeps every value as a float64, can hold the whole function: it only returns
   * arithmetic on numbers it was given or made itself, and only compares numbers in its conditions.
   */
  isPureNumericFunction(fn: { name: string; params: { name: string }[]; body: IRStatement[] }): boolean {
    const known = new Set(fn.params.map(p => p.name));
    const value = (e: IRExpression): boolean => {
      switch (e.kind) {
        case "Literal": return typeof e.value === "number";
        case "Identifier": return known.has(e.name);
        case "BinaryOp": return ["+", "-", "*", "/", "%", "**"].includes(e.op) && value(e.left) && value(e.right);
        case "Call": return e.callee.kind === "Identifier" && e.callee.name === fn.name && !known.has(fn.name)
          && e.args.length === fn.params.length && e.args.every(value);
        default: return false;
      }
    };
    const condition = (e: IRExpression): boolean => e.kind === "BinaryOp"
      && ["<", ">", "<=", ">=", "===", "!==", "==", "!="].includes(e.op) && value(e.left) && value(e.right);
    const statement = (stmt: IRStatement): boolean => {
      switch (stmt.kind) {
        case "Return": return !!stmt.value && value(stmt.value);
        case "If": return condition(stmt.condition) && statement(stmt.then) && (!stmt.else_ || statement(stmt.else_));
        case "Block": return stmt.body.every(statement);
        case "VarDecl": {
          // A local named like a module binding is stored boxed, which $fast cannot read
          if (this.moduleVarNames.has(stmt.name) || !stmt.init || !value(stmt.init)) return false;
          known.add(stmt.name);
          return true;
        }
        default: return false;
      }
    };
    // Running off the end returns undefined, which is not a float64
    const returns = (stmt: IRStatement | undefined): boolean => !!stmt && (stmt.kind === "Return"
      || (stmt.kind === "Block" && returns(stmt.body[stmt.body.length - 1]))
      || (stmt.kind === "If" && returns(stmt.then) && returns(stmt.else_ ?? undefined)));
    return fn.body.every(statement) && returns(fn.body[fn.body.length - 1]);
  }
}

/** Check if a function body references the 'arguments' identifier (non-recursively into nested functions) */
/** ES §9.2.4: ExpectedArgumentCount — params before first with default/rest */
export function expectedArgumentCount(params: { defaultValue: any; isRest: boolean; hasDefaultInBody?: boolean }[]): number {
  let count = 0;
  for (const p of params) {
    if (p.isRest || p.defaultValue || p.hasDefaultInBody) break;
    count++;
  }
  return count;
}

/**
 * Whether a function reads JSFunction.CurrentCallee: one that makes an arguments object outside strict mode, whose callee is the
 * function. This is the test of FunctionWriter, which makes such an object for a function that is no arrow and mentions arguments.
 */
export function readsCallee(fn: IRFunctionDecl): boolean {
  return !fn.isArrow && !fn.isStrict && (mentionsArguments(fn.params) || mentionsArguments(fn.body) || referencesArguments(fn.body));
}

export function referencesArguments(stmts: IRStatement[]): boolean {
  for (const s of stmts) {
    if (!s) continue;
    if (exprRefsArgs(s)) return true;
  }
  return false;
}

function exprRefsArgs(node: any): boolean {
  if (!node || typeof node !== "object") return false;
  if (node.kind === "Identifier" && node.name === "arguments") return true;
  // Don't recurse into nested function/class bodies
  if (node.kind === "Function" || node.kind === "FunctionDecl" || node.kind === "ClassDecl") return false;
  for (const val of fieldValues(node)) {
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item === "object" && exprRefsArgs(item)) return true;
      }
    } else if (val && typeof val === "object" && exprRefsArgs(val)) {
      return true;
    }
  }
  return false;
}

const argumentsMentions = new WeakMap<object, boolean>();
const newTargetMentions = new WeakMap<object, boolean>();

/** Whether a function can read its `new.target`, see mentionsArguments */
export const mentionsNewTarget = (node: any): boolean => mentions(node, "$newTarget", newTargetMentions);

/**
 * Whether a function can read its `arguments`: the name is in its own code or in an arrow function or class inside it.
 * An ordinary function inside has its own. A class counts as a whole, which at worst creates an object nobody reads.
 */
export const mentionsArguments = (node: any): boolean => mentions(node, "arguments", argumentsMentions);

function mentions(node: any, name: string, mentioned: WeakMap<object, boolean>): boolean {
  if (!node || typeof node !== "object") return false;
  const known = mentioned.get(node);
  if (known !== undefined) return known;
  let found = false;
  if (Array.isArray(node)) found = node.some(item => mentions(item, name, mentioned));
  else if (node.kind === "Identifier") found = node.name === name;
  else if ((node.kind === "Function" || node.kind === "FunctionDecl") && !node.isArrow) found = false;
  else found = Object.keys(node).some(key => key !== "strategy" && key !== "loc" && mentions(node[key], name, mentioned));
  mentioned.set(node, found);
  return found;
}

// Forward-declared handler types to avoid circular imports
export interface StatementHandler {
  emit(stmt: IRStatement): void;
}
export interface ExpressionHandler {
  emit(expr: IRExpression): void;
  emitRaw(expr: IRExpression): void;
  emitCondition(expr: IRExpression): void;
  emitDiscarded(expr: IRExpression): void;
  emitAsFloat64(expr: IRExpression): void;
  emitAsString(expr: IRExpression): void;
  emitAsJSValue(expr: IRExpression): void;
  emitStoreTarget(target: IRExpression): void;
  preEvaluateAssignmentTarget(target: IRExpression): IRExpression;
}
export interface FunctionHandler {
  emitModuleFunction(fn: IRFunctionDecl): void;
}
