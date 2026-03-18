/**
 * Function lifecycle emission handler.
 * Extracted from emitter.ts — pure mechanical refactoring.
 */

import type { IRExpression, IRStatement, IRFunctionDecl, IRClassDecl } from "../ir/nodes";
import { DYNAMIC } from "../ir/nodes";
import { ILWriter, escapeILString, sanitizeName } from "./il-writer";
import { JSV, JSOBJ, JSSTR, JSRT, REALM, FUNC3, CLOSURE_ENV } from "./constants";
import { EmitState, type FunctionHandler } from "./emit-state";

export class FunctionWriter implements FunctionHandler {
  constructor(private s: EmitState) {}

  emitModuleFunction(fn: IRFunctionDecl): void {
    // Record source location for runtime stack traces
    if (fn.loc) {
      this.s.sourceMap.set(fn.name, `${fn.loc.file}:${fn.loc.line}`);
    }

    // Save parent state
    const parentCapturedVars = this.s.capturedVars;
    const parentReadsClosure = this.s.readsClosure;
    const parentClosureSlotMap = this.s.closureSlotMap;
    const parentFunctionName = this.s.currentFunctionName;
    const parentDisableFloat64 = this.s.disableFloat64Promotion;
    this.s.currentFunctionName = fn.name;
    this.s.disableFloat64Promotion = fn.isAsync || fn.isGenerator;
    this.s.allowFloat64Promotion = this.s.moduleVarNames.has(fn.name) && !fn.name.startsWith("$")
      && fn.closureCaptures.length === 0 && fn.params.length > 0
      && fn.params.every(p => p.strategy?.mode === "static" && p.strategy?.clrType === "float64" && !p.isRest)
      && this.s.isPureNumericBody(fn.body, fn.name);

    // Deferred locals: emit body first, then write header with all locals
    const parentWriter = this.s.w;
    const bodyWriter = new ILWriter();
    this.s.w = bodyWriter;

    this.s.locals = new Map();
    this.s.localCount = 0;
    this.s.currentLocals = [];
    this.s.staticNumberLocals = new Set();

    // Determine which of this function's variables are captured by inner functions
    this.s.capturedVars = new Map();
    this.findCapturedVarsInBody(fn.body);

    // Determine which variables this function captures from its outer scope
    this.s.readsClosure = fn.closureCaptures || [];

    // Build closure slot map
    if (this.s.pendingClosureSlotMap) {
      this.s.closureSlotMap = this.s.pendingClosureSlotMap;
    } else {
      this.s.closureSlotMap = new Map();
      for (const name of this.s.readsClosure) {
        if (parentCapturedVars.has(name)) {
          this.s.closureSlotMap.set(name, parentCapturedVars.get(name)!);
        }
      }
    }

    // Reserve locals for parameters — promote typed number params to float64
    for (const p of fn.params) {
      if (this.s.canPromoteToFloat64(p.name, p.strategy) && !p.isRest) {
        this.s.addLocal(p.name, "float64");
        this.s.staticNumberLocals.add(p.name);
      } else {
        this.s.addLocal(p.name, JSV);
      }
    }

    // Pre-scan for local variables
    this.s.prescanLocals(fn.body);

    // Store thisArg into a 'this' local so it can be captured by arrow closures
    if (!this.s.locals.has("this")) {
      this.s.addLocal("this", JSV);
    }
    this.s.w.emit(`ldarg.0`);
    this.s.storeLocal("this");

    // If this function creates closures, allocate a ClosureEnv
    if (this.s.capturedVars.size > 0) {
      const envLocal = this.s.addLocal("$env", CLOSURE_ENV);
      this.s.w.emit(`ldc.i4 ${this.s.capturedVars.size}`);
      if (this.s.readsClosure.length > 0) {
        this.s.w.emit(`call ${CLOSURE_ENV} ${CLOSURE_ENV}::get_Current()`);
      } else {
        this.s.w.emit(`ldnull`);
      }
      this.s.w.emit(`newobj instance void ${CLOSURE_ENV}::.ctor(int32, ${CLOSURE_ENV})`);
      this.s.storeLocal("$env");
    }

    // Extract parameters from args array
    for (let i = 0; i < fn.params.length; i++) {
      const p = fn.params[i];
      if (p.isRest) {
        this.s.w.emit(`ldarg.1`);
        this.s.w.emit(`ldc.i4 ${i}`);
        this.s.w.emit(`call ${JSV} ${JSRT}::CreateRestArray(${JSV}[], int32)`);
        this.s.storeLocal(p.name);
      } else {
        this.s.w.emit(`ldarg.1`);
        this.s.w.emit(`ldlen`);
        this.s.w.emit(`conv.i4`);
        this.s.w.emit(`ldc.i4 ${i}`);
        const hasArg = this.s.w.newLabel("HAS_ARG");
        const endArg = this.s.w.newLabel("END_ARG");
        this.s.w.emit(`bgt ${hasArg}`);
        this.s.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.CilBinding.JSValue::Undefined`);

        if (p.defaultValue) {
          this.s.w.emit(`pop`);
          this.s.expressions.emit(p.defaultValue);
        }

        this.s.w.emit(`br ${endArg}`);
        this.s.w.emit(`${hasArg}:`);
        this.s.w.emit(`ldarg.1`);
        this.s.w.emit(`ldc.i4 ${i}`);
        this.s.w.emit(`ldelem ${JSV}`);

        if (p.defaultValue) {
          this.s.w.emit(`dup`);
          this.s.w.emit(`ldfld valuetype [TsClr.Runtime]TsClr.Runtime.CilBinding.JSType ${JSV}::Type`);
          this.s.w.emit(`ldc.i4.0`);
          const notUndef = this.s.w.newLabel("NOT_UNDEF");
          this.s.w.emit(`bne.un ${notUndef}`);
          this.s.w.emit(`pop`);
          this.s.expressions.emit(p.defaultValue);
          this.s.w.emit(`${notUndef}:`);
        }

        this.s.w.emit(`${endArg}:`);
        if (this.s.staticNumberLocals.has(p.name)) {
          this.s.w.emit(`call float64 ${JSV}::ToNum(${JSV})`);
        }
        this.s.storeLocal(p.name);
      }
    }

    // Sync captured parameters to the closure env
    if (this.s.capturedVars.size > 0 && this.s.locals.has("$env")) {
      // Sync 'this' to env if captured by inner arrows
      if (this.s.capturedVars.has("this")) {
        this.s.syncVarToEnv("this");
      }
      for (const p of fn.params) {
        if (this.s.capturedVars.has(p.name)) {
          this.s.syncVarToEnv(p.name);
        }
      }

      for (const name of this.s.readsClosure) {
        if (this.s.capturedVars.has(name) && !fn.params.some(p => p.name === name)) {
          const parentSlot = this.s.closureSlotMap.get(name);
          if (parentSlot !== undefined) {
            this.s.loadLocal("$env");
            this.s.w.emit(`ldc.i4 ${this.s.capturedVars.get(name)}`);
            this.s.loadLocal("$env");
            this.s.w.emit(`callvirt instance ${CLOSURE_ENV} ${CLOSURE_ENV}::get_Parent()`);
            this.s.w.emit(`ldc.i4 ${parentSlot}`);
            this.s.w.emit(`callvirt instance ${JSV} ${CLOSURE_ENV}::Get(int32)`);
            this.s.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
          }
        }
      }
    }

    // Check if all params are typed number AND body is pure numeric → $fast variant redirect
    const isPureNumeric = fn.params.length > 0
      && fn.params.every(p => p.strategy?.mode === "static" && p.strategy?.clrType === "float64" && !p.isRest)
      && fn.closureCaptures.length === 0
      && this.s.moduleVarNames.has(fn.name)
      && !fn.name.startsWith("$")
      && this.s.isPureNumericBody(fn.body, fn.name);

    // Check if we can redirect to a typed variant (params are native float64)
    const hasTypedNumberParams = fn.params.length > 0
      && fn.params.every(p => p.strategy?.mode === "static" && p.strategy?.clrType === "float64" && !p.isRest)
      && fn.closureCaptures.length === 0
      && !fn.body.some(s => hasNestedFunctions(s))
      && this.s.moduleVarNames.has(fn.name)
      && !fn.name.startsWith("$")
      && !fn.isAsync && !fn.isGenerator;

    if (isPureNumeric) {
      // Redirect to $fast variant (all-float64 body)
      for (const p of fn.params) {
        this.s.loadLocal(p.name);
      }
      const paramTypes = fn.params.map(() => "float64").join(", ");
      this.s.w.emit(`call float64 ${this.s.currentModuleClass}::${sanitizeName(fn.name + "$fast")}(${paramTypes})`);
      this.s.w.emit(`call ${JSV} ${JSV}::FromDouble(float64)`);
      this.s.w.emit(`ret`);
    } else if (hasTypedNumberParams) {
      // Redirect to $typed variant (native params, normal body)
      for (const p of fn.params) {
        this.s.loadLocal(p.name);
      }
      const paramTypes = fn.params.map(() => "float64").join(", ");
      this.s.w.emit(`call ${JSV} ${this.s.currentModuleClass}::${sanitizeName(fn.name + "$typed")}(${paramTypes})`);
      this.s.w.emit(`ret`);
    } else {
      // Cache ClosureEnv.get_Current() in a local to avoid repeated thread-static lookups
      if (this.s.readsClosure.length > 0) {
        this.s.addLocal("$env_cache", CLOSURE_ENV);
        this.s.w.emit(`call ${CLOSURE_ENV} ${CLOSURE_ENV}::get_Current()`);
        this.s.storeLocal("$env_cache");
      }

      for (const stmt of fn.body) {
        this.s.statements.emit(stmt);
      }

      this.s.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.CilBinding.JSValue::Undefined`);
      this.s.w.emit(`ret`);
    }

    // Restore state
    this.s.disableFloat64Promotion = parentDisableFloat64;
    this.s.capturedVars = parentCapturedVars;
    this.s.readsClosure = parentReadsClosure;
    this.s.closureSlotMap = parentClosureSlotMap;
    this.s.currentFunctionName = parentFunctionName;

    // Write the method with header
    this.s.w = parentWriter;
    this.s.w.emit(`.method public hidebysig static ${JSV}`);
    this.s.w.emit(`  ${sanitizeName(fn.name)}(${JSV} 'thisArg', ${JSV}[] 'args') cil managed`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    this.s.w.emit(`.maxstack ${this.s.currentMaxStack}`);
    if (this.s.currentLocals.length > 0) {
      const decls = this.s.currentLocals.map((t, i) => `${t} V_${i}`).join(", ");
      this.s.w.emit(`.locals init (${decls})`);
    }
    this.s.w.emitBlank();
    for (const line of bodyWriter.toString().split("\n")) {
      if (line.length > 0) this.s.w.emit(line);
    }
    this.s.w.dedent();
    this.s.w.emit(`}`);
    this.s.w.emitBlank();

    // === Generate $fast typed variant (pure numeric body → all-float64) ===
    const allParamsNumber = fn.params.length > 0
      && fn.params.every(p => p.strategy?.mode === "static" && p.strategy?.clrType === "float64" && !p.isRest)
      && fn.closureCaptures.length === 0
      && this.s.moduleVarNames.has(fn.name)
      && !fn.name.startsWith("$")
      && this.s.isPureNumericBody(fn.body, fn.name);

    if (allParamsNumber) {
      this.emitFastVariant(fn);
    }

    // === Generate $typed variant (typed params, normal body) ===
    // For functions with typed number params but non-pure-numeric bodies.
    // Skips: JSValue[] unpacking, ToNum extraction — params arrive as native float64.
    // Body runs with type-aware locals (float64 for number-typed vars).
    // C# code can call this directly: Module.sieve$typed(100000.0)
    // Don't generate $typed if the body has inner functions that might capture params
    const bodyHasInnerFunctions = fn.body.some(s => hasNestedFunctions(s));
    const hasTypedParams = !allParamsNumber  // don't duplicate if $fast exists
      && fn.params.length > 0
      && fn.params.every(p => p.strategy?.mode === "static" && p.strategy?.clrType === "float64" && !p.isRest)
      && fn.closureCaptures.length === 0
      && !bodyHasInnerFunctions
      && this.s.moduleVarNames.has(fn.name)
      && !fn.name.startsWith("$")
      && !fn.isAsync && !fn.isGenerator;

    if (hasTypedParams) {
      this.emitTypedVariant(fn);
    }
  }

  /** Emit a $fast typed variant: takes float64 params, returns float64, no boxing */
  emitFastVariant(fn: IRFunctionDecl): void {
    const parentWriter = this.s.w;
    const bodyWriter = new ILWriter();
    this.s.w = bodyWriter;

    this.s.locals = new Map();
    this.s.localCount = 0;
    this.s.currentLocals = [];
    this.s.staticNumberLocals = new Set();
    this.s.currentFunctionName = fn.name;
    this.s.currentFastVariant = true;
    this.s.allowFloat64Promotion = true;
    this.s.capturedVars = new Map();
    this.s.readsClosure = [];
    this.s.closureSlotMap = new Map();

    for (let i = 0; i < fn.params.length; i++) {
      this.s.addLocal(fn.params[i].name, "float64");
      this.s.staticNumberLocals.add(fn.params[i].name);
    }

    this.s.prescanLocals(fn.body);

    for (let i = 0; i < fn.params.length; i++) {
      this.s.w.emit(`ldarg ${i}`);
      this.s.storeLocal(fn.params[i].name);
    }

    for (const stmt of fn.body) {
      this.s.statements.emit(stmt);
    }

    this.s.w.emit(`ldc.r8 0`);
    this.s.w.emit(`ret`);

    this.s.currentFastVariant = false;
    this.s.currentFunctionName = null;

    this.s.w = parentWriter;
    const paramSig = fn.params.map((p, i) => `float64 '${p.name}'`).join(", ");
    this.s.w.emit(`.method public hidebysig static float64`);
    this.s.w.emit(`  ${sanitizeName(fn.name + "$fast")}(${paramSig}) cil managed`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    this.s.w.emit(`.maxstack ${this.s.currentMaxStack}`);
    if (this.s.currentLocals.length > 0) {
      const decls = this.s.currentLocals.map((t, i) => `${t} V_${i}`).join(", ");
      this.s.w.emit(`.locals init (${decls})`);
    }
    this.s.w.emitBlank();
    for (const line of bodyWriter.toString().split("\n")) {
      if (line.length > 0) this.s.w.emit(line);
    }
    this.s.w.dedent();
    this.s.w.emit(`}`);
    this.s.w.emitBlank();
  }

  /**
   * Emit a $typed variant: takes native float64 params, returns JSValue.
   * Unlike $fast (which requires pure numeric body), $typed allows any body.
   * Params are stored as float64 locals, body runs with type-aware optimizations.
   * C# code can call this to avoid JSValue[] packing for typed functions.
   */
  emitTypedVariant(fn: IRFunctionDecl): void {
    const parentWriter = this.s.w;
    const bodyWriter = new ILWriter();
    this.s.w = bodyWriter;

    const parentLocals = this.s.locals;
    const parentLocalCount = this.s.localCount;
    const parentCurrentLocals = this.s.currentLocals;
    const parentStaticNumberLocals = this.s.staticNumberLocals;
    const parentFunctionName = this.s.currentFunctionName;
    const parentCapturedVars = this.s.capturedVars;
    const parentReadsClosure = this.s.readsClosure;
    const parentClosureSlotMap = this.s.closureSlotMap;

    this.s.locals = new Map();
    this.s.localCount = 0;
    this.s.currentLocals = [];
    this.s.staticNumberLocals = new Set();
    this.s.currentFunctionName = fn.name;
    this.s.currentFastVariant = false; // NOT fast — normal body emission
    this.s.capturedVars = new Map();
    this.s.readsClosure = [];
    this.s.closureSlotMap = new Map();

    // Params are float64 locals (loaded from native float64 args, no JSValue unpacking)
    for (let i = 0; i < fn.params.length; i++) {
      this.s.addLocal(fn.params[i].name, "float64");
      this.s.staticNumberLocals.add(fn.params[i].name);
    }

    this.s.prescanLocals(fn.body);

    // Load native float64 args directly into locals
    for (let i = 0; i < fn.params.length; i++) {
      this.s.w.emit(`ldarg ${i}`);
      this.s.storeLocal(fn.params[i].name);
    }

    // Emit body normally — type-aware locals handle the rest
    for (const stmt of fn.body) {
      this.s.statements.emit(stmt);
    }

    this.s.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.CilBinding.JSValue::Undefined`);
    this.s.w.emit(`ret`);

    this.s.currentFunctionName = parentFunctionName;
    this.s.capturedVars = parentCapturedVars;
    this.s.readsClosure = parentReadsClosure;
    this.s.closureSlotMap = parentClosureSlotMap;

    // Write the method
    this.s.w = parentWriter;
    const paramSig = fn.params.map((p) => `float64 '${p.name}'`).join(", ");
    this.s.w.emit(`.method public hidebysig static ${JSV}`);
    this.s.w.emit(`  ${sanitizeName(fn.name + "$typed")}(${paramSig}) cil managed`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    this.s.w.emit(`.maxstack ${this.s.currentMaxStack}`);
    if (this.s.currentLocals.length > 0) {
      const decls = this.s.currentLocals.map((t, i) => `${t} V_${i}`).join(", ");
      this.s.w.emit(`.locals init (${decls})`);
    }
    this.s.w.emitBlank();
    for (const line of bodyWriter.toString().split("\n")) {
      if (line.length > 0) this.s.w.emit(line);
    }
    this.s.w.dedent();
    this.s.w.emit(`}`);
    this.s.w.emitBlank();

    // Restore state
    this.s.locals = parentLocals;
    this.s.localCount = parentLocalCount;
    this.s.currentLocals = parentCurrentLocals;
    this.s.staticNumberLocals = parentStaticNumberLocals;
  }

  emitClassAsFunction(cls: IRClassDecl): void {
    const ctorParams = cls.constructor?.params ?? [];

    const parentWriter = this.s.w;
    const bodyWriter = new ILWriter();
    this.s.w = bodyWriter;

    this.s.locals = new Map();
    this.s.localCount = 0;
    this.s.currentLocals = [];
    this.s.staticNumberLocals = new Set();

    const objLocal = this.s.addLocal("$obj", JSOBJ);
    this.s.prescanLocals(cls.constructor?.body ?? []);

    if (cls.superClass && cls.superClass.kind === "Identifier") {
      this.s.currentSuperClassName = cls.superClass.name;
    } else {
      this.s.currentSuperClassName = null;
    }

    this.s.w.emit(`call class ${REALM} ${REALM}::get_Current()`);
    this.s.w.emit(`callvirt instance ${JSOBJ} ${REALM}::CreateObject()`);

    this.s.w.emit(`dup`);
    this.s.w.emit(`ldsfld ${JSV} ${this.s.currentModuleClass}::${sanitizeName(cls.name)}`);
    this.s.w.emit(`ldstr "prototype"`);
    this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
    this.s.w.emit(`callvirt instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSObject::SetPrototype(${JSV})`);

    this.s.storeLocal("$obj");

    for (const prop of cls.properties) {
      this.s.loadLocal("$obj");
      this.s.emitWrapObject();
      this.s.w.emit(`ldstr "${escapeILString(prop.name)}"`);
      if (prop.init) {
        this.s.expressions.emit(prop.init);
      } else {
        this.s.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.CilBinding.JSValue::Undefined`);
      }
      this.s.w.emit(`call bool ${JSV}::SetProp(${JSV}, string, ${JSV})`);
      this.s.w.emit(`pop`);
    }

    for (let i = 0; i < ctorParams.length; i++) {
      this.s.addLocal(ctorParams[i].name, JSV);
      this.s.w.emit(`ldarg.1`);
      this.s.w.emit(`ldlen`);
      this.s.w.emit(`conv.i4`);
      this.s.w.emit(`ldc.i4 ${i}`);
      const hasArg = this.s.w.newLabel("HAS_ARG");
      const endArg = this.s.w.newLabel("END_ARG");
      this.s.w.emit(`bgt ${hasArg}`);
      this.s.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.CilBinding.JSValue::Undefined`);
      this.s.w.emit(`br ${endArg}`);
      this.s.w.emit(`${hasArg}:`);
      this.s.w.emit(`ldarg.1`);
      this.s.w.emit(`ldc.i4 ${i}`);
      this.s.w.emit(`ldelem ${JSV}`);
      this.s.w.emit(`${endArg}:`);
      this.s.storeLocal(ctorParams[i].name);
    }

    if (cls.constructor) {
      // Create a JSValue-typed 'this' local from the JSOBJ $obj
      this.s.addLocal("this", JSV);
      this.s.loadLocal("$obj");
      this.s.emitWrapObject();
      this.s.storeLocal("this");
      for (const stmt of cls.constructor.body) {
        this.s.statements.emit(stmt);
      }
    }

    // Install methods on the object — collect getter/setter pairs
    const classAccessors = new Map<string, { getterLambda?: string; setterLambda?: string }>();
    const normalMethods: typeof cls.methods = [];

    for (const method of cls.methods) {
      if (method.name.startsWith("$getter$") || method.name.startsWith("$setter$")) {
        const isGetter = method.name.startsWith("$getter$");
        const realName = method.name.slice(8);
        if (!classAccessors.has(realName)) classAccessors.set(realName, {});

        const lambdaName = `$method_${cls.name}_${method.name}_${this.s.functionCounter++}`;
        this.s.pendingFunctions.push({
          name: lambdaName,
          decl: {
            kind: "FunctionDecl", name: lambdaName,
            params: method.params,
            body: method.body,
            isArrow: false, isGenerator: false, isAsync: false,
            closureCaptures: [], strategy: DYNAMIC,
          }
        });

        if (isGetter) classAccessors.get(realName)!.getterLambda = lambdaName;
        else classAccessors.get(realName)!.setterLambda = lambdaName;
      } else {
        normalMethods.push(method);
      }
    }

    for (const method of normalMethods) {
      const safeName = method.name.replace(/[^a-zA-Z0-9_]/g, '_');
      const lambdaName = `$method_${cls.name}_${safeName}_${this.s.functionCounter++}`;
      this.s.pendingFunctions.push({
        name: lambdaName,
        decl: {
          kind: "FunctionDecl", name: lambdaName,
          params: method.params,
          body: method.body,
          isArrow: false, isGenerator: false, isAsync: false,
          closureCaptures: [], strategy: DYNAMIC,
        }
      });

      this.s.loadLocal("$obj");
      this.s.emitWrapObject();
      if (method.isComputed && method.computedKey) {
        this.s.expressions.emit(method.computedKey);
        this.s.w.emit(`ldnull`);
        this.s.w.emit(`ldftn ${JSV} ${this.s.currentModuleClass}::${sanitizeName(lambdaName)}(${JSV}, ${JSV}[])`);
        this.s.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
        this.s.w.emit(`ldstr "${escapeILString(method.name)}"`);
        this.s.w.emit(`ldc.i4 ${method.params.length}`);
        this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSFunction::.ctor(${FUNC3}, string, int32)`);
        this.s.emitWrapObject();
        this.s.w.emit(`call bool ${JSV}::SetPropJSV(${JSV}, ${JSV}, ${JSV})`);
      } else {
        this.s.w.emit(`ldstr "${escapeILString(method.name)}"`);
        this.s.w.emit(`ldnull`);
        this.s.w.emit(`ldftn ${JSV} ${this.s.currentModuleClass}::${sanitizeName(lambdaName)}(${JSV}, ${JSV}[])`);
        this.s.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
        this.s.w.emit(`ldstr "${escapeILString(method.name)}"`);
        this.s.w.emit(`ldc.i4 ${method.params.length}`);
        this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSFunction::.ctor(${FUNC3}, string, int32)`);
        this.s.emitWrapObject();
        this.s.w.emit(`call bool ${JSV}::SetProp(${JSV}, string, ${JSV})`);
      }
      this.s.w.emit(`pop`);
    }

    // Install accessor properties
    for (const [name, acc] of classAccessors) {
      this.s.loadLocal("$obj");
      this.s.emitWrapObject();
      this.s.w.emit(`ldstr "${escapeILString(name)}"`);
      if (acc.getterLambda) {
        this.s.w.emit(`ldnull`);
        this.s.w.emit(`ldftn ${JSV} ${this.s.currentModuleClass}::${sanitizeName(acc.getterLambda)}(${JSV}, ${JSV}[])`);
        this.s.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
        this.s.w.emit(`ldstr "get ${escapeILString(name)}"`);
        this.s.w.emit(`ldc.i4.0`);
        this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSFunction::.ctor(${FUNC3}, string, int32)`);
        this.s.emitWrapObject();
      } else {
        this.s.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.CilBinding.JSValue::Undefined`);
      }
      if (acc.setterLambda) {
        this.s.w.emit(`ldnull`);
        this.s.w.emit(`ldftn ${JSV} ${this.s.currentModuleClass}::${sanitizeName(acc.setterLambda)}(${JSV}, ${JSV}[])`);
        this.s.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
        this.s.w.emit(`ldstr "set ${escapeILString(name)}"`);
        this.s.w.emit(`ldc.i4.1`);
        this.s.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.CilBinding.JSFunction::.ctor(${FUNC3}, string, int32)`);
        this.s.emitWrapObject();
      } else {
        this.s.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.CilBinding.JSValue::Undefined`);
      }
      this.s.w.emit(`call void ${JSRT}::DefineAccessor(${JSV}, string, ${JSV}, ${JSV})`);
    }

    this.s.loadLocal("$obj");
    this.s.emitWrapObject();
    this.s.w.emit(`ret`);

    // Write the method with header (deferred pattern)
    this.s.w = parentWriter;
    this.s.w.emit(`.method public hidebysig static ${JSV}`);
    this.s.w.emit(`  ${sanitizeName("$new_" + cls.name)}(${JSV} 'thisArg', ${JSV}[] 'args') cil managed`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    this.s.w.emit(`.maxstack ${this.s.currentMaxStack}`);
    if (this.s.currentLocals.length > 0) {
      const decls = this.s.currentLocals.map((t, i) => `${t} V_${i}`).join(", ");
      this.s.w.emit(`.locals init (${decls})`);
    }
    this.s.w.emitBlank();
    for (const line of bodyWriter.toString().split("\n")) {
      if (line.length > 0) this.s.w.emit(line);
    }
    this.s.w.dedent();
    this.s.w.emit(`}`);
    this.s.w.emitBlank();

    // Also emit a JSFunction constructor wrapper
    this.s.w.emit(`.method public hidebysig static ${JSV}`);
    this.s.w.emit(`  ${sanitizeName("$ctor_" + cls.name)}(${JSV} 'thisArg', ${JSV}[] 'args') cil managed`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    this.s.w.emit(`.maxstack 4`);
    this.s.w.emit(`ldarg.0`);
    this.s.w.emit(`ldarg.1`);
    this.s.w.emit(`call ${JSV} ${this.s.currentModuleClass}::${sanitizeName("$new_" + cls.name)}(${JSV}, ${JSV}[])`);
    this.s.w.emit(`ret`);
    this.s.w.dedent();
    this.s.w.emit(`}`);
    this.s.w.emitBlank();
  }

  /**
   * Find variables in the current scope that are captured by inner functions.
   * Populates this.s.capturedVars with name → slot index.
   */
  findCapturedVarsInBody(body: IRStatement[]): void {
    let slotIndex = 0;
    const findInStatements = (stmts: IRStatement[]) => {
      for (const stmt of stmts) {
        this.findCapturesInStatement(stmt, (name) => {
          if (!this.s.capturedVars.has(name)) {
            this.s.capturedVars.set(name, slotIndex++);
          }
        });
      }
    };
    findInStatements(body);
  }

  findCapturesInStatement(stmt: IRStatement, addCapture: (name: string) => void): void {
    switch (stmt.kind) {
      case "ExpressionStmt":
        this.findCapturesInExpression(stmt.expression, addCapture);
        break;
      case "VarDecl":
        if (stmt.init) this.findCapturesInExpression(stmt.init, addCapture);
        break;
      case "Return":
        if (stmt.value) this.findCapturesInExpression(stmt.value, addCapture);
        break;
      case "Block":
        for (const s of stmt.body) this.findCapturesInStatement(s, addCapture);
        break;
      case "If":
        this.findCapturesInExpression(stmt.condition, addCapture);
        this.findCapturesInStatement(stmt.then, addCapture);
        if (stmt.else_) this.findCapturesInStatement(stmt.else_, addCapture);
        break;
      case "While":
      case "DoWhile":
        this.findCapturesInExpression(stmt.condition, addCapture);
        this.findCapturesInStatement(stmt.body, addCapture);
        break;
      case "For":
        if (stmt.init) this.findCapturesInStatement(stmt.init, addCapture);
        if (stmt.condition) this.findCapturesInExpression(stmt.condition, addCapture);
        if (stmt.update) this.findCapturesInExpression(stmt.update, addCapture);
        this.findCapturesInStatement(stmt.body, addCapture);
        break;
      case "ForOf":
        this.findCapturesInExpression(stmt.iterable, addCapture);
        this.findCapturesInStatement(stmt.body, addCapture);
        break;
    }
  }

  findCapturesInExpression(expr: IRExpression, addCapture: (name: string) => void): void {
    if (expr.kind === "Function") {
      for (const name of expr.closureCaptures) {
        addCapture(name);
      }
    }
    switch (expr.kind) {
      case "Call":
        this.findCapturesInExpression(expr.callee, addCapture);
        if (expr.thisArg) this.findCapturesInExpression(expr.thisArg, addCapture);
        for (const a of expr.args) this.findCapturesInExpression(a, addCapture);
        break;
      case "BinaryOp":
        this.findCapturesInExpression(expr.left, addCapture);
        this.findCapturesInExpression(expr.right, addCapture);
        break;
      case "Assignment":
        this.findCapturesInExpression(expr.target, addCapture);
        this.findCapturesInExpression(expr.value, addCapture);
        break;
      case "ObjectLiteral":
        for (const p of expr.properties) this.findCapturesInExpression(p.value, addCapture);
        break;
      case "ArrayLiteral":
        for (const e of expr.elements) if (e) this.findCapturesInExpression(e, addCapture);
        break;
      case "Conditional":
        this.findCapturesInExpression(expr.condition, addCapture);
        this.findCapturesInExpression(expr.consequent, addCapture);
        this.findCapturesInExpression(expr.alternate, addCapture);
        break;
      case "Logical":
        this.findCapturesInExpression(expr.left, addCapture);
        this.findCapturesInExpression(expr.right, addCapture);
        break;
      case "PropertyAccess":
        this.findCapturesInExpression(expr.object, addCapture);
        break;
      case "ElementAccess":
        this.findCapturesInExpression(expr.object, addCapture);
        this.findCapturesInExpression(expr.index, addCapture);
        break;
      case "New":
        this.findCapturesInExpression(expr.callee, addCapture);
        for (const a of expr.args) this.findCapturesInExpression(a, addCapture);
        break;
    }
  }
}

/** Check if an IR statement contains nested function expressions or declarations */
function hasNestedFunctions(stmt: any): boolean {
  if (!stmt) return false;
  if (stmt.kind === "FunctionDecl") return true;
  if (stmt.kind === "ExpressionStmt" && hasNestedFunctionsExpr(stmt.expression)) return true;
  if (stmt.kind === "Return" && stmt.value && hasNestedFunctionsExpr(stmt.value)) return true;
  if (stmt.kind === "VarDecl" && stmt.init && hasNestedFunctionsExpr(stmt.init)) return true;
  if (stmt.kind === "Block") return stmt.body?.some((s: any) => hasNestedFunctions(s)) ?? false;
  if (stmt.kind === "If") return hasNestedFunctions(stmt.then) || hasNestedFunctions(stmt.else_);
  if (stmt.kind === "For") return hasNestedFunctions(stmt.body) || (stmt.init && hasNestedFunctions(stmt.init));
  if (stmt.kind === "While" || stmt.kind === "DoWhile") return hasNestedFunctions(stmt.body);
  if (stmt.kind === "ForOf") return hasNestedFunctions(stmt.body);
  if (stmt.kind === "TryCatchFinally") {
    return stmt.tryBlock?.some((s: any) => hasNestedFunctions(s))
      || stmt.catchBlock?.some((s: any) => hasNestedFunctions(s))
      || stmt.finallyBlock?.some((s: any) => hasNestedFunctions(s));
  }
  return false;
}

function hasNestedFunctionsExpr(expr: any): boolean {
  if (!expr) return false;
  if (expr.kind === "Function") return true;
  if (expr.kind === "Call") return hasNestedFunctionsExpr(expr.callee) || expr.args?.some((a: any) => hasNestedFunctionsExpr(a));
  if (expr.kind === "New") return expr.args?.some((a: any) => hasNestedFunctionsExpr(a));
  if (expr.kind === "BinaryOp") return hasNestedFunctionsExpr(expr.left) || hasNestedFunctionsExpr(expr.right);
  if (expr.kind === "UnaryOp") return hasNestedFunctionsExpr(expr.operand);
  if (expr.kind === "Assignment") return hasNestedFunctionsExpr(expr.value);
  if (expr.kind === "Conditional") return hasNestedFunctionsExpr(expr.condition) || hasNestedFunctionsExpr(expr.consequent) || hasNestedFunctionsExpr(expr.alternate);
  if (expr.kind === "ArrayLiteral") return expr.elements?.some((e: any) => hasNestedFunctionsExpr(e));
  if (expr.kind === "ObjectLiteral") return expr.properties?.some((p: any) => hasNestedFunctionsExpr(p.value));
  if (expr.kind === "PropertyAccess") return hasNestedFunctionsExpr(expr.object);
  if (expr.kind === "ElementAccess") return hasNestedFunctionsExpr(expr.object) || hasNestedFunctionsExpr(expr.index);
  return false;
}
