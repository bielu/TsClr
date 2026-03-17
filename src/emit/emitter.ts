/**
 * CIL Emitter: converts TsClr-IR to .il text.
 * Spec reference: 05-code-generation.md
 *
 * All user values flow as JSValue (dynamic path for MVP).
 * Functions receive (JSValue thisArg, JSValue[] args) and return JSValue.
 */

import {
  type IRModule, type IRStatement, type IRExpression, type IRFunctionDecl,
  type IRClassDecl, type IRParam, type IRExport,
  DYNAMIC,
} from "../ir/nodes";
import { ILWriter, escapeILString, sanitizeName } from "./il-writer";

const JSV = "class [TsClr.Runtime]TsClr.Runtime.JSValue";
const JSOBJ = "class [TsClr.Runtime]TsClr.Runtime.JSObject";
const JSARR = "class [TsClr.Runtime]TsClr.Runtime.JSArray";
const JSFN = "class [TsClr.Runtime]TsClr.Runtime.JSFunction";
const JSNUM = "class [TsClr.Runtime]TsClr.Runtime.JSNumber";
const JSSTR = "class [TsClr.Runtime]TsClr.Runtime.JSString";
const JSBOOL = "class [TsClr.Runtime]TsClr.Runtime.JSBoolean";
const JSRT = "[TsClr.Runtime]TsClr.Runtime.Operations.JSRuntime";
const REALM = "[TsClr.Runtime]TsClr.Runtime.Environment.Realm";

// Func<JSValue, JSValue[], JSValue> — the JS function delegate type
const FUNC3 = `class [System.Runtime]System.Func\`3<${JSV}, ${JSV}[], ${JSV}>`;
const CLOSURE_ENV = "class [TsClr.Runtime]TsClr.Runtime.ClosureEnv";

export interface EmitResult {
  il: string;
  assemblyName: string;
}

export class CILEmitter {
  private w = new ILWriter();
  private assemblyName: string;
  private modules: IRModule[];
  private locals: Map<string, number> = new Map();
  private localCount = 0;
  private currentLocals: string[] = [];
  private currentMaxStack = 16;
  private functionCounter = 0;
  private pendingFunctions: { name: string; decl: IRFunctionDecl; closureSlotMap?: Map<string, number> }[] = [];
  /** Variables in current scope that are captured by inner functions */
  private capturedVars: Map<string, number> = new Map(); // name → slot index in ClosureEnv
  /** Whether current function reads from ClosureEnv.Current (is itself a closure) */
  private readsClosure: string[] = []; // names this function captures from outer scope
  /** Maps closure-captured variable names to slot indices (for inner functions reading from closure) */
  private closureSlotMap: Map<string, number> = new Map();
  /** Pre-computed slot map for the next pending function to be emitted */
  private pendingClosureSlotMap: Map<string, number> | undefined;
  /** Current class super class name (for super() calls) */
  private currentSuperClassName: string | null = null;
  /** Whether we're currently emitting the module $Initialize method */
  private isInModuleInit = false;

  /** Map from local import name → { moduleClass, exportName } for cross-module resolution */
  private importBindings: Map<string, { moduleClass: string; exportName: string }> = new Map();
  /** Stack of labeled loop targets: label name → { breakLabel, continueLabel } */
  private labeledLoops: Map<string, { breakLabel: string; continueLabel: string }> = new Map();
  /** Stack of anonymous (unlabeled) loop break/continue targets */
  private loopBreakStack: string[] = [];
  private loopContinueStack: string[] = [];

  constructor(assemblyName: string, modules: IRModule[]) {
    this.assemblyName = assemblyName;
    this.modules = modules;
  }

  emit(): EmitResult {
    this.emitAssemblyHeader();

    for (const mod of this.modules) {
      this.emitModule(mod);
    }

    this.emitEntryPoint();
    return { il: this.w.toString(), assemblyName: this.assemblyName };
  }

  // === Assembly header ===

  private emitAssemblyHeader(): void {
    this.w.emit(`.assembly extern System.Runtime`);
    this.w.emit(`{`);
    this.w.emit(`  .publickeytoken = (B0 3F 5F 7F 11 D5 0A 3A)`);
    this.w.emit(`}`);
    this.w.emitBlank();
    this.w.emit(`.assembly extern System.Console`);
    this.w.emit(`{`);
    this.w.emit(`  .publickeytoken = (B0 3F 5F 7F 11 D5 0A 3A)`);
    this.w.emit(`}`);
    this.w.emitBlank();
    this.w.emit(`.assembly extern TsClr.Runtime { }`);
    this.w.emitBlank();
    this.w.emit(`.assembly ${sanitizeName(this.assemblyName)}`);
    this.w.emit(`{`);
    this.w.emit(`  .ver 1:0:0:0`);
    this.w.emit(`}`);
    this.w.emitBlank();
    this.w.emit(`.module ${sanitizeName(this.assemblyName)}.dll`);
    this.w.emitBlank();
  }

  // === Module emission ===

  private emitModule(mod: IRModule): void {
    const className = this.moduleClassName(mod.name);

    this.w.emit(`.class public abstract sealed auto ansi ${sanitizeName(className)}`);
    this.w.emit(`  extends [System.Runtime]System.Object`);
    this.w.emit(`{`);
    this.w.indent();

    // Static fields for module-level variables
    const moduleVars = this.collectModuleVars(mod.body);
    // Also include function declarations and class declarations as module vars
    for (const stmt of mod.body) {
      if (stmt.kind === "FunctionDecl" && !moduleVars.includes(stmt.name)) {
        moduleVars.push(stmt.name);
      }
      if (stmt.kind === "ClassDecl" && !moduleVars.includes(stmt.name)) {
        moduleVars.push(stmt.name);
      }
    }
    // Exclude variables that are captured by closures (they need local + closure env)
    const capturedByClosures = this.findAllCapturedVarsInModule(mod.body);
    const filteredModuleVars = moduleVars.filter(v => !capturedByClosures.has(v));
    this.moduleVarNames = new Set(filteredModuleVars);
    for (const v of filteredModuleVars) {
      this.w.emit(`.field public static ${JSV} ${sanitizeName(v)}`);
    }
    if (filteredModuleVars.length > 0) this.w.emitBlank();

    // Module initialization flag
    this.w.emit(`.field private static bool '$initialized'`);
    this.w.emitBlank();

    this.currentModuleClass = sanitizeName(className);

    // Build import bindings for this module
    this.importBindings = new Map();
    for (const imp of mod.imports) {
      // Resolve the source module name from the import specifier
      const sourceModName = imp.source.replace(/^\.\//, "").replace(/\.(ts|js|tsx|jsx)$/, "");
      const sourceModClass = sanitizeName(this.moduleClassName(sourceModName));

      for (const binding of imp.bindings) {
        this.importBindings.set(binding.local, {
          moduleClass: sourceModClass,
          exportName: binding.imported === "default" ? "default" : binding.imported,
        });
      }
    }

    // Emit functions declared at module level
    for (const stmt of mod.body) {
      if (stmt.kind === "FunctionDecl") {
        this.emitModuleFunction(stmt);
      } else if (stmt.kind === "ClassDecl") {
        this.emitClassAsFunction(stmt);
      }
    }

    // $Initialize method (this may generate pending functions like lambdas)
    this.emitModuleInit(mod, moduleVars);

    // Emit any lambda/closure functions that were deferred (from init or other functions)
    // Keep looping because lambdas can generate more lambdas
    while (this.pendingFunctions.length > 0) {
      const { name, decl, closureSlotMap } = this.pendingFunctions.shift()!;
      // If this function has a pre-computed closure slot map, install it
      if (closureSlotMap) {
        this.pendingClosureSlotMap = closureSlotMap;
      }
      this.emitModuleFunction({ ...decl, name });
      this.pendingClosureSlotMap = undefined;
    }

    // Export getters
    for (const exp of mod.exports) {
      this.emitExportGetter(exp, className);
    }

    this.w.dedent();
    this.w.emit(`}`);
    this.w.emitBlank();
  }

  /** Find all variable names that are captured by any closure in the module body */
  private findAllCapturedVarsInModule(body: IRStatement[]): Set<string> {
    const captured = new Set<string>();
    const walk = (stmts: IRStatement[]) => {
      for (const stmt of stmts) {
        this.walkForCaptures(stmt, captured);
      }
    };
    walk(body);
    return captured;
  }

  private walkForCaptures(stmt: IRStatement, captured: Set<string>): void {
    switch (stmt.kind) {
      case "ExpressionStmt":
        this.walkExprForCaptures(stmt.expression, captured);
        break;
      case "VarDecl":
        if (stmt.init) this.walkExprForCaptures(stmt.init, captured);
        break;
      case "Return":
        if (stmt.value) this.walkExprForCaptures(stmt.value, captured);
        break;
      case "Block":
        for (const s of stmt.body) this.walkForCaptures(s, captured);
        break;
      case "If":
        this.walkExprForCaptures(stmt.condition, captured);
        this.walkForCaptures(stmt.then, captured);
        if (stmt.else_) this.walkForCaptures(stmt.else_, captured);
        break;
      case "While":
      case "DoWhile":
        this.walkExprForCaptures(stmt.condition, captured);
        this.walkForCaptures(stmt.body, captured);
        break;
      case "For":
        if (stmt.init) this.walkForCaptures(stmt.init, captured);
        if (stmt.condition) this.walkExprForCaptures(stmt.condition, captured);
        if (stmt.update) this.walkExprForCaptures(stmt.update, captured);
        this.walkForCaptures(stmt.body, captured);
        break;
      case "ForOf":
        this.walkExprForCaptures(stmt.iterable, captured);
        this.walkForCaptures(stmt.body, captured);
        break;
      case "Throw":
        this.walkExprForCaptures(stmt.value, captured);
        break;
    }
  }

  private walkExprForCaptures(expr: IRExpression, captured: Set<string>): void {
    if (expr.kind === "Function") {
      for (const c of expr.closureCaptures) captured.add(c);
      for (const s of expr.body) this.walkForCaptures(s as any, captured);
    }
    switch (expr.kind) {
      case "BinaryOp":
        this.walkExprForCaptures(expr.left, captured);
        this.walkExprForCaptures(expr.right, captured);
        break;
      case "Call":
        this.walkExprForCaptures(expr.callee, captured);
        if (expr.thisArg) this.walkExprForCaptures(expr.thisArg, captured);
        for (const a of expr.args) this.walkExprForCaptures(a, captured);
        break;
      case "Assignment":
        this.walkExprForCaptures(expr.value, captured);
        break;
      case "ObjectLiteral":
        for (const p of expr.properties) this.walkExprForCaptures(p.value, captured);
        break;
      case "ArrayLiteral":
        for (const e of expr.elements) if (e) this.walkExprForCaptures(e, captured);
        break;
      case "PropertyAccess":
        this.walkExprForCaptures(expr.object, captured);
        break;
      case "ElementAccess":
        this.walkExprForCaptures(expr.object, captured);
        this.walkExprForCaptures(expr.index, captured);
        break;
      case "Logical":
        this.walkExprForCaptures(expr.left, captured);
        this.walkExprForCaptures(expr.right, captured);
        break;
      case "Conditional":
        this.walkExprForCaptures(expr.condition, captured);
        this.walkExprForCaptures(expr.consequent, captured);
        this.walkExprForCaptures(expr.alternate, captured);
        break;
      case "New":
        this.walkExprForCaptures(expr.callee, captured);
        for (const a of expr.args) this.walkExprForCaptures(a, captured);
        break;
      case "UnaryOp":
        this.walkExprForCaptures(expr.operand, captured);
        break;
      case "UpdateOp":
        this.walkExprForCaptures(expr.operand, captured);
        break;
    }
  }

  private moduleClassName(moduleName: string): string {
    return `TsClr.Modules.${moduleName.replace(/[\/\\\.]/g, "_")}`;
  }

  private collectModuleVars(body: IRStatement[]): string[] {
    const vars: string[] = [];
    for (const stmt of body) {
      if (stmt.kind === "Block") {
        for (const s of stmt.body) {
          if (s.kind === "VarDecl") vars.push(s.name);
        }
      }
      if (stmt.kind === "VarDecl") vars.push(stmt.name);
    }
    return vars;
  }

  // === Function emission ===

  private emitModuleFunction(fn: IRFunctionDecl): void {
    // Save parent closure state
    const parentCapturedVars = this.capturedVars;
    const parentReadsClosure = this.readsClosure;
    const parentClosureSlotMap = this.closureSlotMap;

    // Deferred locals: emit body first, then write header with all locals
    const parentWriter = this.w;
    const bodyWriter = new ILWriter();
    this.w = bodyWriter;

    this.locals = new Map();
    this.localCount = 0;
    this.currentLocals = [];

    // Determine which of this function's variables are captured by inner functions
    this.capturedVars = new Map();
    this.findCapturedVarsInBody(fn.body);

    // Determine which variables this function captures from its outer scope
    this.readsClosure = fn.closureCaptures || [];

    // Build closure slot map: use pre-computed map if available (from pending function),
    // otherwise build from parent's capturedVars
    if (this.pendingClosureSlotMap) {
      this.closureSlotMap = this.pendingClosureSlotMap;
    } else {
      this.closureSlotMap = new Map();
      for (const name of this.readsClosure) {
        if (parentCapturedVars.has(name)) {
          this.closureSlotMap.set(name, parentCapturedVars.get(name)!);
        }
      }
    }

    // Reserve locals for parameters (extracted from args array)
    for (const p of fn.params) {
      this.addLocal(p.name, JSV);
    }

    // Pre-scan for local variables
    this.prescanLocals(fn.body);

    // If this function creates closures, allocate a ClosureEnv
    if (this.capturedVars.size > 0) {
      const envLocal = this.addLocal("$env", CLOSURE_ENV);
      this.w.emit(`ldc.i4 ${this.capturedVars.size}`);
      // Chain to parent env if we also read from closure
      if (this.readsClosure.length > 0) {
        this.w.emit(`call ${CLOSURE_ENV} ${CLOSURE_ENV}::get_Current()`);
      } else {
        this.w.emit(`ldnull`);
      }
      this.w.emit(`newobj instance void ${CLOSURE_ENV}::.ctor(int32, ${CLOSURE_ENV})`);
      this.emitStoreLocal("$env");
    }

    // Extract parameters from args array
    for (let i = 0; i < fn.params.length; i++) {
      const p = fn.params[i];
      if (p.isRest) {
        // Rest param: collect remaining args into a JSArray
        this.w.emit(`ldarg.1`); // args JSValue[]
        this.w.emit(`ldc.i4 ${i}`); // start index
        this.w.emit(`call ${JSV} ${JSRT}::CreateRestArray(${JSV}[], int32)`);
        this.emitStoreLocal(p.name);
      } else {
        // Load args[i] with bounds check
        this.w.emit(`ldarg.1`); // args array
        this.w.emit(`ldlen`);
        this.w.emit(`conv.i4`);
        this.w.emit(`ldc.i4 ${i}`);
        const hasArg = this.w.newLabel("HAS_ARG");
        const endArg = this.w.newLabel("END_ARG");
        this.w.emit(`bgt ${hasArg}`);
        // arg missing → undefined
        this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);

        if (p.defaultValue) {
          this.w.emit(`pop`);
          this.emitExpression(p.defaultValue);
        }

        this.w.emit(`br ${endArg}`);
        this.w.emit(`${hasArg}:`);
        this.w.emit(`ldarg.1`);
        this.w.emit(`ldc.i4 ${i}`);
        this.w.emit(`ldelem.ref`);

        // Check if undefined and use default
        if (p.defaultValue) {
          this.w.emit(`dup`);
          this.w.emit(`callvirt instance valuetype [TsClr.Runtime]TsClr.Runtime.JSType ${JSV}::get_Type()`);
          this.w.emit(`ldc.i4.0`); // JSType.Undefined = 0
          const notUndef = this.w.newLabel("NOT_UNDEF");
          this.w.emit(`bne.un ${notUndef}`);
          this.w.emit(`pop`);
          this.emitExpression(p.defaultValue);
          this.w.emit(`${notUndef}:`);
        }

        this.w.emit(`${endArg}:`);
        this.emitStoreLocal(p.name);
      }
    }

    // Sync captured parameters to the closure env
    if (this.capturedVars.size > 0 && this.locals.has("$env")) {
      for (const p of fn.params) {
        if (this.capturedVars.has(p.name)) {
          this.syncVarToEnv(p.name);
        }
      }

      // For relayed captures (captured from parent and re-captured by children),
      // read from ClosureEnv.Current (parent's env) and store into our env
      for (const name of this.readsClosure) {
        if (this.capturedVars.has(name) && !fn.params.some(p => p.name === name)) {
          // This variable was captured from parent; relay it to our env for children
          const parentSlot = this.closureSlotMap.get(name);
          if (parentSlot !== undefined) {
            this.emitLoadLocal("$env");
            this.w.emit(`ldc.i4 ${this.capturedVars.get(name)}`);
            // Read from parent env (which is now the parent of our env)
            this.emitLoadLocal("$env");
            this.w.emit(`callvirt instance ${CLOSURE_ENV} ${CLOSURE_ENV}::get_Parent()`);
            this.w.emit(`ldc.i4 ${parentSlot}`);
            this.w.emit(`callvirt instance ${JSV} ${CLOSURE_ENV}::Get(int32)`);
            this.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
          }
        }
      }
    }

    // Emit body
    for (const stmt of fn.body) {
      this.emitStatement(stmt);
    }

    // Implicit return undefined
    this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
    this.w.emit(`ret`);

    // Restore closure state
    this.capturedVars = parentCapturedVars;
    this.readsClosure = parentReadsClosure;
    this.closureSlotMap = parentClosureSlotMap;

    // Write the method with header
    this.w = parentWriter;
    this.w.emit(`.method public hidebysig static ${JSV}`);
    this.w.emit(`  ${sanitizeName(fn.name)}(${JSV} 'thisArg', ${JSV}[] 'args') cil managed`);
    this.w.emit(`{`);
    this.w.indent();
    this.w.emit(`.maxstack ${this.currentMaxStack}`);
    if (this.currentLocals.length > 0) {
      const decls = this.currentLocals.map((t, i) => `${t} V_${i}`).join(", ");
      this.w.emit(`.locals init (${decls})`);
    }
    this.w.emitBlank();
    for (const line of bodyWriter.toString().split("\n")) {
      if (line.length > 0) this.w.emit(line);
    }
    this.w.dedent();
    this.w.emit(`}`);
    this.w.emitBlank();
  }

  private emitClassAsFunction(cls: IRClassDecl): void {
    // Emit a constructor function for the class — uses deferred locals pattern
    const ctorParams = cls.constructor?.params ?? [];

    const parentWriter = this.w;
    const bodyWriter = new ILWriter();
    this.w = bodyWriter;

    this.locals = new Map();
    this.localCount = 0;
    this.currentLocals = [];

    const objLocal = this.addLocal("$obj", JSOBJ);
    this.prescanLocals(cls.constructor?.body ?? []);

    // Track super class for super() calls
    if (cls.superClass && cls.superClass.kind === "Identifier") {
      this.currentSuperClassName = cls.superClass.name;
    } else {
      this.currentSuperClassName = null;
    }

    // Create new JSObject
    this.w.emit(`call class ${REALM} ${REALM}::get_Current()`);
    this.w.emit(`callvirt instance ${JSOBJ} ${REALM}::CreateObject()`);

    // Set prototype from the constructor's prototype property
    this.w.emit(`dup`);
    this.w.emit(`ldsfld ${JSV} ${this.currentModuleClass}::${sanitizeName(cls.name)}`);
    this.w.emit(`ldstr "prototype"`);
    this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
    this.w.emit(`callvirt instance ${JSV} ${JSV}::Get(${JSV})`);
    this.w.emit(`callvirt instance void [TsClr.Runtime]TsClr.Runtime.JSObject::set_Prototype(${JSV})`);

    this.emitStoreLocal("$obj");

    // Set properties from class property declarations
    for (const prop of cls.properties) {
      this.emitLoadLocal("$obj");
      this.w.emit(`ldstr "${escapeILString(prop.name)}"`);
      this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
      if (prop.init) {
        this.emitExpression(prop.init);
      } else {
        this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
      }
      this.w.emit(`callvirt instance bool ${JSV}::Set(${JSV}, ${JSV})`);
      this.w.emit(`pop`);
    }

    // Extract constructor params
    for (let i = 0; i < ctorParams.length; i++) {
      this.addLocal(ctorParams[i].name, JSV);
      this.w.emit(`ldarg.1`);
      this.w.emit(`ldlen`);
      this.w.emit(`conv.i4`);
      this.w.emit(`ldc.i4 ${i}`);
      const hasArg = this.w.newLabel("HAS_ARG");
      const endArg = this.w.newLabel("END_ARG");
      this.w.emit(`bgt ${hasArg}`);
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
      this.w.emit(`br ${endArg}`);
      this.w.emit(`${hasArg}:`);
      this.w.emit(`ldarg.1`);
      this.w.emit(`ldc.i4 ${i}`);
      this.w.emit(`ldelem.ref`);
      this.w.emit(`${endArg}:`);
      this.emitStoreLocal(ctorParams[i].name);
    }

    // Emit constructor body (with 'this' = $obj)
    if (cls.constructor) {
      // Map 'this' to $obj
      this.locals.set("this", this.locals.get("$obj")!);
      for (const stmt of cls.constructor.body) {
        this.emitStatement(stmt);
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

        const lambdaName = `$method_${cls.name}_${method.name}_${this.functionCounter++}`;
        this.pendingFunctions.push({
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
      const lambdaName = `$method_${cls.name}_${method.name}_${this.functionCounter++}`;
      this.pendingFunctions.push({
        name: lambdaName,
        decl: {
          kind: "FunctionDecl", name: lambdaName,
          params: method.params,
          body: method.body,
          isArrow: false, isGenerator: false, isAsync: false,
          closureCaptures: [], strategy: DYNAMIC,
        }
      });

      this.emitLoadLocal("$obj");
      this.w.emit(`ldstr "${escapeILString(method.name)}"`);
      this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
      this.w.emit(`ldnull`);
      this.w.emit(`ldftn ${JSV} ${this.currentModuleClass}::${sanitizeName(lambdaName)}(${JSV}, ${JSV}[])`);
      this.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
      this.w.emit(`ldstr "${escapeILString(method.name)}"`);
      this.w.emit(`ldc.i4 ${method.params.length}`);
      this.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.JSFunction::.ctor(${FUNC3}, string, int32)`);
      this.w.emit(`callvirt instance bool ${JSV}::Set(${JSV}, ${JSV})`);
      this.w.emit(`pop`);
    }

    // Install accessor properties
    for (const [name, acc] of classAccessors) {
      this.emitLoadLocal("$obj");
      this.w.emit(`ldstr "${escapeILString(name)}"`);
      if (acc.getterLambda) {
        this.w.emit(`ldnull`);
        this.w.emit(`ldftn ${JSV} ${this.currentModuleClass}::${sanitizeName(acc.getterLambda)}(${JSV}, ${JSV}[])`);
        this.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
        this.w.emit(`ldstr "get ${escapeILString(name)}"`);
        this.w.emit(`ldc.i4.0`);
        this.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.JSFunction::.ctor(${FUNC3}, string, int32)`);
      } else {
        this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
      }
      if (acc.setterLambda) {
        this.w.emit(`ldnull`);
        this.w.emit(`ldftn ${JSV} ${this.currentModuleClass}::${sanitizeName(acc.setterLambda)}(${JSV}, ${JSV}[])`);
        this.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
        this.w.emit(`ldstr "set ${escapeILString(name)}"`);
        this.w.emit(`ldc.i4.1`);
        this.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.JSFunction::.ctor(${FUNC3}, string, int32)`);
      } else {
        this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
      }
      this.w.emit(`call void ${JSRT}::DefineAccessor(${JSV}, string, ${JSV}, ${JSV})`);
    }

    this.emitLoadLocal("$obj");
    this.w.emit(`ret`);

    // Write the method with header (deferred pattern)
    this.w = parentWriter;
    this.w.emit(`.method public hidebysig static ${JSV}`);
    this.w.emit(`  ${sanitizeName("$new_" + cls.name)}(${JSV} 'thisArg', ${JSV}[] 'args') cil managed`);
    this.w.emit(`{`);
    this.w.indent();
    this.w.emit(`.maxstack ${this.currentMaxStack}`);
    if (this.currentLocals.length > 0) {
      const decls = this.currentLocals.map((t, i) => `${t} V_${i}`).join(", ");
      this.w.emit(`.locals init (${decls})`);
    }
    this.w.emitBlank();
    for (const line of bodyWriter.toString().split("\n")) {
      if (line.length > 0) this.w.emit(line);
    }
    this.w.dedent();
    this.w.emit(`}`);
    this.w.emitBlank();

    // Also emit a JSFunction constructor wrapper
    this.w.emit(`.method public hidebysig static ${JSV}`);
    this.w.emit(`  ${sanitizeName("$ctor_" + cls.name)}(${JSV} 'thisArg', ${JSV}[] 'args') cil managed`);
    this.w.emit(`{`);
    this.w.indent();
    this.w.emit(`.maxstack 4`);
    this.w.emit(`ldarg.0`); // thisArg (ignored for construct)
    this.w.emit(`ldarg.1`); // args
    this.w.emit(`call ${JSV} ${this.currentModuleClass}::${sanitizeName("$new_" + cls.name)}(${JSV}, ${JSV}[])`);
    this.w.emit(`ret`);
    this.w.dedent();
    this.w.emit(`}`);
    this.w.emitBlank();
  }

  private currentModuleClass = "";

  // === Module init ===

  private emitModuleInit(mod: IRModule, moduleVars: string[]): void {
    const className = this.moduleClassName(mod.name);
    this.currentModuleClass = sanitizeName(className);

    // Use a deferred approach: emit body to a separate writer, then prepend locals
    const parentWriter = this.w;
    const bodyWriter = new ILWriter();
    this.w = bodyWriter;

    this.locals = new Map();
    this.localCount = 0;
    this.currentLocals = [];

    // Pre-scan for declared locals
    for (const stmt of mod.body) {
      if (stmt.kind !== "FunctionDecl" && stmt.kind !== "ClassDecl") {
        this.prescanLocals([stmt]);
      }
    }

    // Analyze captured vars for module-level closures
    this.capturedVars = new Map();
    this.readsClosure = [];
    this.closureSlotMap = new Map();
    const topLevelStmts = mod.body.filter(s => s.kind !== "FunctionDecl" && s.kind !== "ClassDecl");
    this.findCapturedVarsInBody(topLevelStmts);

    // If module-level code has captured vars, create a ClosureEnv
    if (this.capturedVars.size > 0) {
      this.addLocal("$env", CLOSURE_ENV);
      this.w.emit(`ldc.i4 ${this.capturedVars.size}`);
      this.w.emit(`ldnull`);
      this.w.emit(`newobj instance void ${CLOSURE_ENV}::.ctor(int32, ${CLOSURE_ENV})`);
      this.emitStoreLocal("$env");
    }

    // Guard against double-init
    const alreadyInit = this.w.newLabel("ALREADY_INIT");
    this.w.emit(`ldsfld bool ${sanitizeName(className)}::'$initialized'`);
    this.w.emit(`brtrue ${alreadyInit}`);
    this.w.emit(`ldc.i4.1`);
    this.w.emit(`stsfld bool ${sanitizeName(className)}::'$initialized'`);
    this.w.emitBlank();

    // Register class constructors as module-level variables
    for (const stmt of mod.body) {
      if (stmt.kind === "ClassDecl") {
        // Store the constructor function as a module-level variable
        this.w.emit(`ldnull`);
        this.w.emit(`ldftn ${JSV} ${sanitizeName(className)}::${sanitizeName("$ctor_" + stmt.name)}(${JSV}, ${JSV}[])`);
        this.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
        this.w.emit(`ldstr "${escapeILString(stmt.name)}"`);
        this.w.emit(`ldc.i4.0`);
        this.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.JSFunction::.ctor(${FUNC3}, string, int32)`);

        // Install static methods on the constructor function
        for (const sm of stmt.staticMethods) {
          const smLambda = `$static_${stmt.name}_${sm.name}_${this.functionCounter++}`;
          this.pendingFunctions.push({
            name: smLambda,
            decl: {
              kind: "FunctionDecl",
              name: smLambda,
              params: sm.params,
              body: sm.body,
              isArrow: false, isGenerator: false, isAsync: false,
              closureCaptures: [],
              strategy: DYNAMIC,
            }
          });

          this.w.emit(`dup`); // dup the constructor JSFunction
          this.w.emit(`ldstr "${escapeILString(sm.name)}"`);
          this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);

          this.w.emit(`ldnull`);
          this.w.emit(`ldftn ${JSV} ${sanitizeName(className)}::${sanitizeName(smLambda)}(${JSV}, ${JSV}[])`);
          this.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
          this.w.emit(`ldstr "${escapeILString(sm.name)}"`);
          this.w.emit(`ldc.i4 ${sm.params.length}`);
          this.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.JSFunction::.ctor(${FUNC3}, string, int32)`);
          this.w.emit(`callvirt instance bool ${JSV}::Set(${JSV}, ${JSV})`);
          this.w.emit(`pop`);
        }

        // Set up prototype object on constructor
        this.w.emit(`dup`); // dup constructor
        this.w.emit(`ldstr "prototype"`);
        this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
        this.w.emit(`call class ${REALM} ${REALM}::get_Current()`);
        this.w.emit(`callvirt instance ${JSOBJ} ${REALM}::CreateObject()`);

        // If this class extends another, set prototype chain
        if (stmt.superClass && stmt.superClass.kind === "Identifier") {
          this.w.emit(`dup`); // dup the prototype object
          // Load parent's prototype: Parent.prototype
          this.w.emit(`ldsfld ${JSV} ${sanitizeName(className)}::${sanitizeName(stmt.superClass.name)}`);
          this.w.emit(`ldstr "prototype"`);
          this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
          this.w.emit(`callvirt instance ${JSV} ${JSV}::Get(${JSV})`);
          this.w.emit(`callvirt instance void [TsClr.Runtime]TsClr.Runtime.JSObject::set_Prototype(${JSV})`);
        }

        this.w.emit(`callvirt instance bool ${JSV}::Set(${JSV}, ${JSV})`);
        this.w.emit(`pop`);

        this.w.emit(`stsfld ${JSV} ${sanitizeName(className)}::${sanitizeName(stmt.name)}`);
      }
    }

    // Register function declarations as module-level variables
    for (const stmt of mod.body) {
      if (stmt.kind === "FunctionDecl") {
        this.w.emit(`ldnull`);
        this.w.emit(`ldftn ${JSV} ${sanitizeName(className)}::${sanitizeName(stmt.name)}(${JSV}, ${JSV}[])`);
        this.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
        this.w.emit(`ldstr "${escapeILString(stmt.name)}"`);
        this.w.emit(`ldc.i4 ${stmt.params.length}`);
        this.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.JSFunction::.ctor(${FUNC3}, string, int32)`);
        this.w.emit(`stsfld ${JSV} ${sanitizeName(className)}::${sanitizeName(stmt.name)}`);
      }
    }

    // Emit top-level statements (excluding function/class declarations)
    this.isInModuleInit = true;
    for (const stmt of mod.body) {
      if (stmt.kind !== "FunctionDecl" && stmt.kind !== "ClassDecl") {
        this.emitStatement(stmt);
      }
    }
    this.isInModuleInit = false;

    this.w.emit(`${alreadyInit}:`);
    this.w.emit(`ret`);

    // Now write the method header with all locals (including those added during emission)
    this.w = parentWriter;
    this.w.emit(`.method public hidebysig static void '$Initialize'() cil managed`);
    this.w.emit(`{`);
    this.w.indent();
    this.w.emit(`.maxstack ${this.currentMaxStack}`);
    if (this.currentLocals.length > 0) {
      const decls = this.currentLocals.map((t, i) => `${t} V_${i}`).join(", ");
      this.w.emit(`.locals init (${decls})`);
    }
    this.w.emitBlank();
    // Append the body
    for (const line of bodyWriter.toString().split("\n")) {
      if (line.length > 0) this.w.emit(line);
    }
    this.w.dedent();
    this.w.emit(`}`);
    this.w.emitBlank();
  }

  private emitExportGetter(exp: IRExport, className: string): void {
    this.w.emit(`.method public hidebysig static ${JSV}`);
    this.w.emit(`  ${sanitizeName("$GetExport$" + exp.exported)}() cil managed`);
    this.w.emit(`{`);
    this.w.indent();
    this.w.emit(`.maxstack 1`);
    this.w.emit(`ldsfld ${JSV} ${sanitizeName(className)}::${sanitizeName(exp.local)}`);
    this.w.emit(`ret`);
    this.w.dedent();
    this.w.emit(`}`);
    this.w.emitBlank();
  }

  // === Entry point ===

  private emitEntryPoint(): void {
    const BOOTSTRAPPER = "[TsClr.Runtime]TsClr.Runtime.Modules.Bootstrapper";
    const CONFIG = "[TsClr.Runtime]TsClr.Runtime.Modules.TsClrConfig";

    this.w.emit(`.class public auto ansi beforefieldinit 'TsClr.EntryPoint'`);
    this.w.emit(`  extends [System.Runtime]System.Object`);
    this.w.emit(`{`);
    this.w.indent();
    this.w.emit(`.method public hidebysig static void Main(string[] args) cil managed`);
    this.w.emit(`{`);
    this.w.indent();
    this.w.emit(`.entrypoint`);
    this.w.emit(`.maxstack 4`);
    this.w.emit(`.locals init (`);
    this.w.emit(`  class ${BOOTSTRAPPER} bootstrapper`);
    this.w.emit(`)`);
    this.w.emitBlank();

    // Create bootstrapper
    this.w.emit(`newobj instance void ${BOOTSTRAPPER}::.ctor()`);
    this.w.emit(`stloc.0`);
    this.w.emitBlank();

    // Create a delegate that initialises all modules in dependency order
    // We use a lambda: () => { mod1.$Initialize(); mod2.$Initialize(); ... }
    this.w.emit(`ldloc.0`); // bootstrapper
    this.w.emit(`ldarg.0`); // args

    // Create delegate wrapping the $InitializeAll method
    this.w.emit(`ldnull`);
    this.w.emit(`ldftn void 'TsClr.EntryPoint'::'$InitializeAll'()`);
    this.w.emit(`newobj instance void [System.Runtime]System.Action::.ctor(object, native int)`);
    this.w.emitBlank();

    // Load config (null = auto-detect tsclr.imports.json)
    this.w.emit(`ldnull`);
    this.w.emitBlank();

    // Call bootstrapper.Main(args, initDelegate, config)
    this.w.emit(`callvirt instance void ${BOOTSTRAPPER}::Main(`);
    this.w.emit(`  string[],`);
    this.w.emit(`  class [System.Runtime]System.Action,`);
    this.w.emit(`  class ${CONFIG}`);
    this.w.emit(`)`);
    this.w.emitBlank();

    this.w.emit(`ret`);
    this.w.dedent();
    this.w.emit(`}`);
    this.w.emitBlank();

    // Static method that initialises all modules in dependency order
    this.w.emit(`.method private hidebysig static void '$InitializeAll'() cil managed`);
    this.w.emit(`{`);
    this.w.indent();
    this.w.emit(`.maxstack 1`);
    for (const mod of this.modules) {
      const className = this.moduleClassName(mod.name);
      this.w.emit(`call void ${sanitizeName(className)}::'$Initialize'()`);
    }
    this.w.emit(`ret`);
    this.w.dedent();
    this.w.emit(`}`);

    this.w.dedent();
    this.w.emit(`}`);
    this.w.emitBlank();
  }

  // === Statement emission ===

  private emitStatement(stmt: IRStatement): void {
    switch (stmt.kind) {
      case "Block":
        for (const s of stmt.body) this.emitStatement(s);
        break;
      case "VarDecl":
        this.emitVarDecl(stmt);
        break;
      case "ExpressionStmt":
        this.emitExpression(stmt.expression);
        // Discard result unless void
        this.w.emit(`pop`);
        break;
      case "Return":
        if (stmt.value) {
          this.emitExpression(stmt.value);
        } else {
          this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
        }
        this.w.emit(`ret`);
        break;
      case "If":
        this.emitIf(stmt);
        break;
      case "While":
        this.emitWhile(stmt);
        break;
      case "DoWhile":
        this.emitDoWhile(stmt);
        break;
      case "For":
        this.emitFor(stmt);
        break;
      case "ForOf":
        this.emitForOf(stmt);
        break;
      case "Throw":
        this.emitExpression(stmt.value);
        this.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.JSException::.ctor(${JSV})`);
        this.w.emit(`throw`);
        break;
      case "TryCatchFinally":
        this.emitTryCatch(stmt);
        break;
      case "FunctionDecl":
        // Function declarations at non-module level become local functions
        this.emitLocalFunctionDecl(stmt);
        break;
      case "Break":
        if (stmt.label && this.labeledLoops.has(stmt.label)) {
          this.w.emit(`br ${this.labeledLoops.get(stmt.label)!.breakLabel}`);
        } else if (this.loopBreakStack.length > 0) {
          this.w.emit(`br ${this.loopBreakStack[this.loopBreakStack.length - 1]}`);
        } else {
          this.w.emit(`br BREAK_TARGET`);
        }
        break;
      case "Continue":
        if (stmt.label && this.labeledLoops.has(stmt.label)) {
          this.w.emit(`br ${this.labeledLoops.get(stmt.label)!.continueLabel}`);
        } else if (this.loopContinueStack.length > 0) {
          this.w.emit(`br ${this.loopContinueStack[this.loopContinueStack.length - 1]}`);
        } else {
          this.w.emit(`br CONTINUE_TARGET`);
        }
        break;
      default:
        this.w.emit(`// TODO: ${(stmt as any).kind}`);
    }
  }

  private emitVarDecl(decl: { kind: "VarDecl"; name: string; init: IRExpression | null; strategy: any }): void {
    if (decl.init) {
      this.emitExpression(decl.init);
    } else {
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
    }

    // Module-level variables always store to static fields (for exports and cross-scope access)
    if (this.moduleVarNames.has(decl.name)) {
      this.w.emit(`stsfld ${JSV} ${this.currentModuleClass}::${sanitizeName(decl.name)}`);
    } else {
      if (!this.locals.has(decl.name)) {
        this.addLocal(decl.name, JSV);
      }
      this.emitStoreLocal(decl.name);

      // If this variable is captured, also sync it to the closure env
      if (this.capturedVars.has(decl.name) && this.locals.has("$env")) {
        this.syncVarToEnv(decl.name);
      }
    }
  }

  /** Sync a local variable's value to the closure env (for captured vars) */
  private syncVarToEnv(name: string): void {
    this.emitLoadLocal("$env");
    this.w.emit(`ldc.i4 ${this.capturedVars.get(name)}`);
    this.emitLoadLocal(name);
    this.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
  }

  private emitIf(stmt: { condition: IRExpression; then: IRStatement; else_: IRStatement | null }): void {
    const elseLabel = this.w.newLabel("IF_ELSE");
    const endLabel = this.w.newLabel("IF_END");

    this.emitExpression(stmt.condition);
    this.emitToBoolean();

    if (stmt.else_) {
      this.w.emit(`brfalse ${elseLabel}`);
      this.emitStatement(stmt.then);
      this.w.emit(`br ${endLabel}`);
      this.w.emit(`${elseLabel}:`);
      this.emitStatement(stmt.else_);
      this.w.emit(`${endLabel}:`);
    } else {
      this.w.emit(`brfalse ${endLabel}`);
      this.emitStatement(stmt.then);
      this.w.emit(`${endLabel}:`);
    }
  }

  private emitWhile(stmt: { condition: IRExpression; body: IRStatement; label?: string }): void {
    const condLabel = this.w.newLabel("WHILE_COND");
    const bodyLabel = this.w.newLabel("WHILE_BODY");
    const endLabel = this.w.newLabel("WHILE_END");

    this.loopBreakStack.push(endLabel);
    this.loopContinueStack.push(condLabel);
    if (stmt.label) {
      this.labeledLoops.set(stmt.label, { breakLabel: endLabel, continueLabel: condLabel });
    }

    this.w.emit(`br ${condLabel}`);
    this.w.emit(`${bodyLabel}:`);
    this.emitStatement(stmt.body);
    this.w.emit(`${condLabel}:`);
    this.emitExpression(stmt.condition);
    this.emitToBoolean();
    this.w.emit(`brtrue ${bodyLabel}`);
    this.w.emit(`${endLabel}:`);

    this.loopBreakStack.pop();
    this.loopContinueStack.pop();
    if (stmt.label) {
      this.labeledLoops.delete(stmt.label);
    }
  }

  private emitDoWhile(stmt: { condition: IRExpression; body: IRStatement; label?: string }): void {
    const bodyLabel = this.w.newLabel("DO_BODY");
    const condLabel = this.w.newLabel("DO_COND");
    const endLabel = this.w.newLabel("DO_END");

    this.loopBreakStack.push(endLabel);
    this.loopContinueStack.push(condLabel);
    if (stmt.label) {
      this.labeledLoops.set(stmt.label, { breakLabel: endLabel, continueLabel: condLabel });
    }

    this.w.emit(`${bodyLabel}:`);
    this.emitStatement(stmt.body);
    this.w.emit(`${condLabel}:`);
    this.emitExpression(stmt.condition);
    this.emitToBoolean();
    this.w.emit(`brtrue ${bodyLabel}`);
    this.w.emit(`${endLabel}:`);

    this.loopBreakStack.pop();
    this.loopContinueStack.pop();
    if (stmt.label) {
      this.labeledLoops.delete(stmt.label);
    }
  }

  private emitFor(stmt: { init: IRStatement | null; condition: IRExpression | null; update: IRExpression | null; body: IRStatement; label?: string }): void {
    const condLabel = this.w.newLabel("FOR_COND");
    const bodyLabel = this.w.newLabel("FOR_BODY");
    const endLabel = this.w.newLabel("FOR_END");

    // Register break/continue targets
    this.loopBreakStack.push(endLabel);
    this.loopContinueStack.push(condLabel);
    if (stmt.label) {
      this.labeledLoops.set(stmt.label, { breakLabel: endLabel, continueLabel: condLabel });
    }

    // Detect per-iteration let scoping: is the init a let/const VarDecl that's captured?
    const perIterationVars = this.getPerIterationVars(stmt.init);

    if (stmt.init) this.emitStatement(stmt.init);
    this.w.emit(`br ${condLabel}`);
    this.w.emit(`${bodyLabel}:`);

    // Per-iteration scoping: create a fresh env at the start of each iteration
    if (perIterationVars.length > 0 && this.locals.has("$env")) {
      // Save current env values, create new env, copy values in
      const envSize = this.capturedVars.size;
      this.w.emit(`ldc.i4 ${envSize}`);
      this.w.emit(`ldnull`);
      this.w.emit(`newobj instance void ${CLOSURE_ENV}::.ctor(int32, ${CLOSURE_ENV})`);
      this.emitStoreLocal("$env");

      // Copy per-iteration vars into the fresh env
      for (const varName of perIterationVars) {
        if (this.capturedVars.has(varName)) {
          this.syncVarToEnv(varName);
        }
      }
    }

    this.emitStatement(stmt.body);

    if (stmt.update) {
      // For per-iteration vars, temporarily remove them from capturedVars
      // so the update doesn't sync to the (per-iteration) env
      const savedSlots = new Map<string, number>();
      for (const varName of perIterationVars) {
        if (this.capturedVars.has(varName)) {
          savedSlots.set(varName, this.capturedVars.get(varName)!);
          this.capturedVars.delete(varName);
        }
      }

      this.emitExpression(stmt.update);
      this.w.emit(`pop`);

      // Restore capturedVars
      for (const [name, slot] of savedSlots) {
        this.capturedVars.set(name, slot);
      }
    }
    this.w.emit(`${condLabel}:`);
    if (stmt.condition) {
      this.emitExpression(stmt.condition);
      this.emitToBoolean();
      this.w.emit(`brtrue ${bodyLabel}`);
    } else {
      this.w.emit(`br ${bodyLabel}`); // infinite loop
    }
    this.w.emit(`${endLabel}:`);

    // Unregister break/continue targets
    this.loopBreakStack.pop();
    this.loopContinueStack.pop();
    if (stmt.label) {
      this.labeledLoops.delete(stmt.label);
    }
  }

  /** Find variables declared in a for-init that are captured by closures in the body */
  private getPerIterationVars(init: IRStatement | null): string[] {
    if (!init) return [];
    const vars: string[] = [];
    if (init.kind === "Block") {
      for (const s of init.body) {
        if (s.kind === "VarDecl" && s.declKind === "let" && this.capturedVars.has(s.name)) {
          vars.push(s.name);
        }
      }
    } else if (init.kind === "VarDecl" && init.declKind === "let" && this.capturedVars.has(init.name)) {
      vars.push(init.name);
    }
    return vars;
  }

  private emitForOf(stmt: { variable: string; iterable: IRExpression; body: IRStatement; label?: string }): void {
    // For MVP: assume iterable is a JSArray and loop by index
    if (!this.locals.has(stmt.variable)) {
      this.addLocal(stmt.variable, JSV);
    }
    const idxLocal = "$forof_idx_" + this.w.newLabel("");
    const arrLocal = "$forof_arr_" + this.w.newLabel("");
    this.addLocal(idxLocal, "int32");
    this.addLocal(arrLocal, JSV);

    // Store the iterable
    this.emitExpression(stmt.iterable);
    this.emitStoreLocal(arrLocal);

    // i = 0
    this.w.emit(`ldc.i4.0`);
    this.emitStoreLocalRaw(idxLocal);

    const condLabel = this.w.newLabel("FOROF_COND");
    const bodyLabel = this.w.newLabel("FOROF_BODY");
    const endLabel = this.w.newLabel("FOROF_END");

    // Register break/continue targets
    this.loopBreakStack.push(endLabel);
    this.loopContinueStack.push(condLabel);
    if (stmt.label) {
      this.labeledLoops.set(stmt.label, { breakLabel: endLabel, continueLabel: condLabel });
    }

    this.w.emit(`br ${condLabel}`);
    this.w.emit(`${bodyLabel}:`);

    // variable = arr[i]
    this.emitLoadLocal(arrLocal);
    this.emitLoadLocalRaw(idxLocal);
    this.w.emit(`conv.r8`);
    this.w.emit(`newobj instance void ${JSNUM}::.ctor(float64)`);
    this.w.emit(`callvirt instance ${JSV} ${JSV}::Get(${JSV})`);
    this.emitStoreLocal(stmt.variable);

    this.emitStatement(stmt.body);

    // i++
    this.emitLoadLocalRaw(idxLocal);
    this.w.emit(`ldc.i4.1`);
    this.w.emit(`add`);
    this.emitStoreLocalRaw(idxLocal);

    this.w.emit(`${condLabel}:`);
    // i < arr.length
    this.emitLoadLocalRaw(idxLocal);
    this.w.emit(`conv.r8`);
    this.emitLoadLocal(arrLocal);
    this.w.emit(`ldstr "length"`);
    this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
    this.w.emit(`callvirt instance ${JSV} ${JSV}::Get(${JSV})`);
    this.w.emit(`callvirt instance float64 ${JSV}::ToNumber()`);
    this.w.emit(`clt`);
    this.w.emit(`brtrue ${bodyLabel}`);
    this.w.emit(`${endLabel}:`);

    // Unregister break/continue targets
    this.loopBreakStack.pop();
    this.loopContinueStack.pop();
    if (stmt.label) {
      this.labeledLoops.delete(stmt.label);
    }
  }

  private emitTryCatch(stmt: { tryBlock: IRStatement[]; catchParam: string | null; catchBlock: IRStatement[] | null; finallyBlock: IRStatement[] | null }): void {
    const endTry = this.w.newLabel("END_TRY");

    if (stmt.catchBlock && stmt.finallyBlock) {
      // CIL requires nested try for try/catch/finally
      this.w.emit(`.try`);
      this.w.emit(`{`);
      this.w.indent();

      this.w.emit(`.try`);
      this.w.emit(`{`);
      this.w.indent();
      for (const s of stmt.tryBlock) this.emitStatement(s);
      this.w.emit(`leave ${endTry}`);
      this.w.dedent();
      this.w.emit(`}`);

      this.w.emit(`catch [TsClr.Runtime]TsClr.Runtime.JSException`);
      this.w.emit(`{`);
      this.w.indent();
      if (stmt.catchParam) {
        if (!this.locals.has(stmt.catchParam)) this.addLocal(stmt.catchParam, JSV);
        this.w.emit(`callvirt instance ${JSV} [TsClr.Runtime]TsClr.Runtime.JSException::get_ErrorValue()`);
        this.emitStoreLocal(stmt.catchParam);
      } else {
        this.w.emit(`pop`);
      }
      for (const s of stmt.catchBlock) this.emitStatement(s);
      this.w.emit(`leave ${endTry}`);
      this.w.dedent();
      this.w.emit(`}`);

      this.w.emit(`leave ${endTry}`);
      this.w.dedent();
      this.w.emit(`}`);

      this.w.emit(`finally`);
      this.w.emit(`{`);
      this.w.indent();
      for (const s of stmt.finallyBlock) this.emitStatement(s);
      this.w.emit(`endfinally`);
      this.w.dedent();
      this.w.emit(`}`);
    } else {
      this.w.emit(`.try`);
      this.w.emit(`{`);
      this.w.indent();
      for (const s of stmt.tryBlock) this.emitStatement(s);
      this.w.emit(`leave ${endTry}`);
      this.w.dedent();
      this.w.emit(`}`);

      if (stmt.catchBlock) {
        this.w.emit(`catch [TsClr.Runtime]TsClr.Runtime.JSException`);
        this.w.emit(`{`);
        this.w.indent();
        if (stmt.catchParam) {
          if (!this.locals.has(stmt.catchParam)) this.addLocal(stmt.catchParam, JSV);
          this.w.emit(`callvirt instance ${JSV} [TsClr.Runtime]TsClr.Runtime.JSException::get_ErrorValue()`);
          this.emitStoreLocal(stmt.catchParam);
        } else {
          this.w.emit(`pop`);
        }
        for (const s of stmt.catchBlock) this.emitStatement(s);
        this.w.emit(`leave ${endTry}`);
        this.w.dedent();
        this.w.emit(`}`);
      }

      if (stmt.finallyBlock) {
        this.w.emit(`finally`);
        this.w.emit(`{`);
        this.w.indent();
        for (const s of stmt.finallyBlock) this.emitStatement(s);
        this.w.emit(`endfinally`);
        this.w.dedent();
        this.w.emit(`}`);
      }
    }

    this.w.emit(`${endTry}:`);
  }

  private emitLocalFunctionDecl(fn: IRFunctionDecl): void {
    // Create a JSFunction from the module-level static method
    const lambdaName = `$lambda_${fn.name}_${this.functionCounter++}`;
    this.pendingFunctions.push({ name: lambdaName, decl: fn });

    this.w.emit(`ldnull`);
    this.w.emit(`ldftn ${JSV} ${this.currentModuleClass}::${sanitizeName(lambdaName)}(${JSV}, ${JSV}[])`);
    this.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
    this.w.emit(`ldstr "${escapeILString(fn.name)}"`);
    this.w.emit(`ldc.i4 ${fn.params.length}`);
    this.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.JSFunction::.ctor(${FUNC3}, string, int32)`);
    this.emitStoreLocal(fn.name);
  }

  // === Expression emission ===

  emitExpression(expr: IRExpression): void {
    switch (expr.kind) {
      case "Literal":
        this.emitLiteral(expr);
        break;
      case "Identifier":
        this.emitIdentifier(expr);
        break;
      case "BinaryOp":
        this.emitBinaryOp(expr);
        break;
      case "UnaryOp":
        this.emitUnaryOp(expr);
        break;
      case "UpdateOp":
        this.emitUpdateOp(expr);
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
        this.emitExpression(expr.object);
        this.emitExpression(expr.index);
        this.w.emit(`callvirt instance ${JSV} ${JSV}::Get(${JSV})`);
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
        this.emitExpression(expr.operand);
        this.w.emit(`call ${JSV} ${JSRT}::TypeOf(${JSV})`);
        break;
      case "InstanceOf":
        this.emitExpression(expr.left);
        this.emitExpression(expr.right);
        this.w.emit(`call bool ${JSRT}::InstanceOf(${JSV}, ${JSV})`);
        this.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::FromBool(bool)`);
        break;
      default:
        this.w.emit(`// TODO expression: ${(expr as any).kind}`);
        this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
    }
  }

  private emitLiteral(lit: { value: string | number | boolean | null | undefined }): void {
    if (lit.value === undefined) {
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
    } else if (lit.value === null) {
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Null`);
    } else if (lit.value === true) {
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::True`);
    } else if (lit.value === false) {
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::False`);
    } else if (typeof lit.value === "number") {
      this.w.emit(`ldc.r8 ${lit.value}`);
      this.w.emit(`newobj instance void ${JSNUM}::.ctor(float64)`);
    } else if (typeof lit.value === "string") {
      this.w.emit(`ldstr "${escapeILString(lit.value)}"`);
      this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
    }
  }

  // Names that are always resolved from the global object (not module fields)
  private static GLOBAL_NAMES = new Set([
    "console", "Math", "globalThis", "undefined", "NaN", "Infinity",
    "isNaN", "isFinite", "parseInt", "parseFloat",
    "Object", "Array", "Function", "String", "Number", "Boolean",
    "Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError",
    "JSON", "Date", "RegExp", "Map", "Set", "WeakMap", "WeakSet",
    "Promise", "Symbol", "Proxy", "Reflect",
  ]);

  private moduleVarNames = new Set<string>();

  private emitIdentifier(id: { name: string; binding: string }): void {
    if (id.name === "this") {
      if (this.locals.has("this")) {
        this.emitLoadLocal("this");
      } else {
        this.w.emit(`ldarg.0`); // thisArg
      }
      return;
    }

    // Check if this variable is captured from an outer scope (read from ClosureEnv.Current)
    if (this.readsClosure.includes(id.name)) {
      this.emitClosureRead(id.name);
      return;
    }

    // Check for local variable
    if (this.locals.has(id.name)) {
      this.emitLoadLocal(id.name);
      return;
    }

    // Check for imported binding (cross-module)
    if (this.importBindings.has(id.name)) {
      const binding = this.importBindings.get(id.name)!;
      this.w.emit(`call ${JSV} ${binding.moduleClass}::${sanitizeName("$GetExport$" + binding.exportName)}()`);
      return;
    }

    // Check for module-level variable (static field)
    if (this.moduleVarNames.has(id.name)) {
      this.w.emit(`ldsfld ${JSV} ${this.currentModuleClass}::${sanitizeName(id.name)}`);
      return;
    }

    // Resolve from global object
    this.w.emit(`call class ${REALM} ${REALM}::get_Current()`);
    this.w.emit(`callvirt instance ${JSOBJ} ${REALM}::get_GlobalObject()`);
    this.w.emit(`ldstr "${escapeILString(id.name)}"`);
    this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
    this.w.emit(`callvirt instance ${JSV} ${JSV}::Get(${JSV})`);
  }

  /** Read a captured variable from ClosureEnv.Current */
  private emitClosureRead(name: string): void {
    this.w.emit(`call ${CLOSURE_ENV} ${CLOSURE_ENV}::get_Current()`);
    // Find the slot index — we need to look up what slot the outer scope assigned
    // For now, use a name-based approach: the outer's capturedVars map
    // Since we might not have direct access, store the mapping during function creation
    const slot = this.closureSlotMap.get(name);
    if (slot !== undefined) {
      this.w.emit(`ldc.i4 ${slot}`);
      this.w.emit(`callvirt instance ${JSV} ${CLOSURE_ENV}::Get(int32)`);
    } else {
      // Fallback: try parent env slots or treat as undefined
      this.w.emit(`pop`); // pop the env
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
    }
  }

  /** Write to a captured variable in ClosureEnv.Current */
  private emitClosureWrite(name: string): void {
    const slot = this.closureSlotMap.get(name);
    if (slot !== undefined) {
      // Value is on stack
      const tmp = "$cw_tmp_" + this.w.newLabel("");
      if (!this.locals.has(tmp)) this.addLocal(tmp, JSV);
      this.emitStoreLocal(tmp);
      this.w.emit(`call ${CLOSURE_ENV} ${CLOSURE_ENV}::get_Current()`);
      this.w.emit(`ldc.i4 ${slot}`);
      this.emitLoadLocal(tmp);
      this.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
    }
  }

  private emitBinaryOp(expr: { op: string; left: IRExpression; right: IRExpression }): void {
    // Dynamic path: call JSRuntime operations
    this.emitExpression(expr.left);
    this.emitExpression(expr.right);

    const runtimeOps: Record<string, string> = {
      "+": "Add", "-": "Subtract", "*": "Multiply", "/": "Divide",
      "%": "Remainder", "**": "Exponentiate",
      "<": "LessThan", ">": "GreaterThan",
      "<=": "LessThanOrEqual", ">=": "GreaterThanOrEqual",
      "&": "BitwiseAnd", "|": "BitwiseOr", "^": "BitwiseXor",
      "<<": "LeftShift", ">>": "SignedRightShift", ">>>": "UnsignedRightShift",
    };

    if (runtimeOps[expr.op]) {
      this.w.emit(`call ${JSV} ${JSRT}::${runtimeOps[expr.op]}(${JSV}, ${JSV})`);
    } else if (expr.op === "===") {
      this.w.emit(`call bool ${JSRT}::StrictEquals(${JSV}, ${JSV})`);
      this.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::FromBool(bool)`);
    } else if (expr.op === "!==") {
      this.w.emit(`call bool ${JSRT}::StrictEquals(${JSV}, ${JSV})`);
      this.w.emit(`ldc.i4.0`);
      this.w.emit(`ceq`);
      this.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::FromBool(bool)`);
    } else if (expr.op === "==") {
      this.w.emit(`call bool ${JSRT}::AbstractEquals(${JSV}, ${JSV})`);
      this.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::FromBool(bool)`);
    } else if (expr.op === "!=") {
      this.w.emit(`call bool ${JSRT}::AbstractEquals(${JSV}, ${JSV})`);
      this.w.emit(`ldc.i4.0`);
      this.w.emit(`ceq`);
      this.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::FromBool(bool)`);
    } else if (expr.op === ",") {
      // Comma operator: evaluate left, discard, evaluate right
      // Left is already on stack, right is already on stack
      // Need to: pop the right, pop the left's result, push right's result
      // Actually both are already evaluated and on stack. We need:
      // Discard left result, keep right result
      const tmpR = "$comma_r_" + this.w.newLabel("");
      if (!this.locals.has(tmpR)) this.addLocal(tmpR, JSV);
      this.emitStoreLocal(tmpR); // store right
      this.w.emit(`pop`);        // discard left
      this.emitLoadLocal(tmpR);  // push right back
    } else if (expr.op === "in") {
      // "key" in obj → obj.Has(key) — args are already on stack as [left=key, right=obj]
      // Need to swap: obj.Has(key)
      const tmpKey = "$in_key_" + this.w.newLabel("");
      const tmpObj = "$in_obj_" + this.w.newLabel("");
      if (!this.locals.has(tmpKey)) this.addLocal(tmpKey, JSV);
      if (!this.locals.has(tmpObj)) this.addLocal(tmpObj, JSV);
      this.emitStoreLocal(tmpObj);
      this.emitStoreLocal(tmpKey);
      this.emitLoadLocal(tmpObj);
      this.emitLoadLocal(tmpKey);
      this.w.emit(`callvirt instance bool ${JSV}::Has(${JSV})`);
      this.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::FromBool(bool)`);
    }
  }

  private emitUnaryOp(expr: { op: string; operand: IRExpression }): void {
    if (expr.op === "delete") {
      // delete obj.prop → obj.Delete(key)
      if (expr.operand.kind === "PropertyAccess") {
        this.emitExpression(expr.operand.object);
        this.w.emit(`ldstr "${escapeILString(expr.operand.property)}"`);
        this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
        this.w.emit(`callvirt instance bool ${JSV}::Delete(${JSV})`);
        this.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::FromBool(bool)`);
      } else if (expr.operand.kind === "ElementAccess") {
        this.emitExpression(expr.operand.object);
        this.emitExpression(expr.operand.index);
        this.w.emit(`callvirt instance bool ${JSV}::Delete(${JSV})`);
        this.w.emit(`call ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::FromBool(bool)`);
      } else {
        this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::True`);
      }
      return;
    }

    this.emitExpression(expr.operand);
    switch (expr.op) {
      case "-": this.w.emit(`call ${JSV} ${JSRT}::UnaryMinus(${JSV})`); break;
      case "+": this.w.emit(`call ${JSV} ${JSRT}::UnaryPlus(${JSV})`); break;
      case "!": this.w.emit(`call ${JSV} ${JSRT}::LogicalNot(${JSV})`); break;
      case "~": this.w.emit(`call ${JSV} ${JSRT}::BitwiseNot(${JSV})`); break;
      case "void":
        this.w.emit(`pop`);
        this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
        break;
    }
  }

  private emitUpdateOp(expr: { op: "++" | "--"; prefix: boolean; operand: IRExpression }): void {
    // For identifiers: load, add/sub 1, store, return appropriate value
    if (expr.operand.kind === "Identifier") {
      if (expr.prefix) {
        this.emitExpression(expr.operand);
        this.w.emit(`callvirt instance float64 ${JSV}::ToNumber()`);
        this.w.emit(`ldc.r8 ${expr.op === "++" ? "1" : "-1"}`);
        this.w.emit(`add`);
        this.w.emit(`newobj instance void ${JSNUM}::.ctor(float64)`);
        this.w.emit(`dup`);
        this.emitStoreTarget(expr.operand);
      } else {
        this.emitExpression(expr.operand);
        this.w.emit(`dup`);
        this.w.emit(`callvirt instance float64 ${JSV}::ToNumber()`);
        this.w.emit(`ldc.r8 ${expr.op === "++" ? "1" : "-1"}`);
        this.w.emit(`add`);
        this.w.emit(`newobj instance void ${JSNUM}::.ctor(float64)`);
        this.emitStoreTarget(expr.operand);
      }
    }
  }

  private emitCall(call: { callee: IRExpression; thisArg: IRExpression | null; args: IRExpression[] }): void {
    // Special: runtime helper functions
    if (call.callee.kind === "Identifier" && call.callee.name === "$runtime_keys") {
      this.emitExpression(call.args[0]);
      this.w.emit(`call ${JSV} ${JSRT}::GetOwnKeys(${JSV})`);
      return;
    }

    // Special: $runtime_objectRest(source, excludeKeysArray) → create object with remaining properties
    if (call.callee.kind === "Identifier" && call.callee.name === "$runtime_objectRest") {
      this.emitExpression(call.args[0]);
      this.emitExpression(call.args[1]);
      this.w.emit(`call ${JSV} ${JSRT}::ObjectRest(${JSV}, ${JSV})`);
      return;
    }

    // Special: super(args) in a class constructor
    if (call.callee.kind === "Identifier" && call.callee.name === "super" && this.currentSuperClassName) {
      // Call parent $new_ to create an initialized object, then copy props to $obj
      this.emitLoadLocal("$obj");  // destination
      // Call parent constructor directly as static method
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`); // thisArg
      // Build args array
      this.w.emit(`ldc.i4 ${call.args.length}`);
      this.w.emit(`newarr [TsClr.Runtime]TsClr.Runtime.JSValue`);
      for (let i = 0; i < call.args.length; i++) {
        this.w.emit(`dup`);
        this.w.emit(`ldc.i4 ${i}`);
        this.emitExpression(call.args[i]);
        this.w.emit(`stelem.ref`);
      }
      this.w.emit(`call ${JSV} ${this.currentModuleClass}::${sanitizeName("$new_" + this.currentSuperClassName)}(${JSV}, ${JSV}[])`);
      // Copy properties from parent result to $obj
      this.w.emit(`call void [TsClr.Runtime]TsClr.Runtime.Operations.JSRuntime::CopyProperties(${JSOBJ}, ${JSV})`);
      // Result is $obj (already on stack from constructor wrapper)
      this.emitLoadLocal("$obj");
      return;
    }

    // Push thisArg
    if (call.thisArg) {
      this.emitExpression(call.thisArg);
    } else {
      this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
    }

    // Push callee (resolve from property if method call)
    if (call.callee.kind === "PropertyAccess") {
      // Method call: we need the function from obj.prop
      this.emitExpression(call.callee.object);
      this.w.emit(`ldstr "${escapeILString(call.callee.property)}"`);
      this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
      this.w.emit(`callvirt instance ${JSV} ${JSV}::Get(${JSV})`);
    } else {
      this.emitExpression(call.callee);
    }

    // Build args array (handle spread)
    const hasSpread = call.args.some(a => a.kind === "Spread");
    if (hasSpread) {
      // Use runtime helper: SpreadArgs builds a flat JSValue[] from mixed args/spreads
      // First create a temp array of "arg descriptors", then call SpreadArgs
      // Simpler approach: create JSArray, push or concat each arg
      this.w.emit(`call class ${REALM} ${REALM}::get_Current()`);
      this.w.emit(`callvirt instance ${JSARR} ${REALM}::CreateArray()`);
      for (const arg of call.args) {
        this.w.emit(`dup`);
        if (arg.kind === "Spread") {
          this.emitExpression(arg.argument);
          this.w.emit(`call void ${JSRT}::SpreadIntoArray(${JSARR}, ${JSV})`);
        } else {
          this.emitExpression(arg);
          this.w.emit(`callvirt instance void [TsClr.Runtime]TsClr.Runtime.JSArray::Push(${JSV})`);
        }
      }
      // Convert JSArray to JSValue[]
      this.w.emit(`call ${JSV}[] ${JSRT}::ArrayToArgs(${JSARR})`);
    } else {
      this.w.emit(`ldc.i4 ${call.args.length}`);
      this.w.emit(`newarr [TsClr.Runtime]TsClr.Runtime.JSValue`);
      for (let i = 0; i < call.args.length; i++) {
        this.w.emit(`dup`);
        this.w.emit(`ldc.i4 ${i}`);
        this.emitExpression(call.args[i]);
        this.w.emit(`stelem.ref`);
      }
    }

    // Stack: [thisArg, func, argsArray]
    // Need to swap: func.Call(thisArg, args)
    // Use local to reorganize stack
    const tmpArgs = "$call_args_" + this.w.newLabel("");
    const tmpFunc = "$call_func_" + this.w.newLabel("");
    const tmpThis = "$call_this_" + this.w.newLabel("");

    if (!this.locals.has(tmpArgs)) this.addLocal(tmpArgs, `${JSV}[]`);
    if (!this.locals.has(tmpFunc)) this.addLocal(tmpFunc, JSV);
    if (!this.locals.has(tmpThis)) this.addLocal(tmpThis, JSV);

    this.emitStoreLocal(tmpArgs); // store args
    this.emitStoreLocal(tmpFunc); // store func
    this.emitStoreLocal(tmpThis); // store this

    this.emitLoadLocal(tmpFunc);
    this.emitLoadLocal(tmpThis);
    this.emitLoadLocal(tmpArgs);
    this.w.emit(`callvirt instance ${JSV} ${JSV}::Call(${JSV}, ${JSV}[])`);
  }

  private emitNew(expr: { callee: IRExpression; args: IRExpression[] }): void {
    // Special: $runtime_regex → create JSRegExp directly
    if (expr.callee.kind === "Identifier" && expr.callee.name === "$runtime_regex") {
      // args[0] = pattern, args[1] = flags — both are string literals
      this.emitExpression(expr.args[0]);
      this.w.emit(`callvirt instance string ${JSV}::ToStringJS()`);
      if (expr.args.length > 1) {
        this.emitExpression(expr.args[1]);
        this.w.emit(`callvirt instance string ${JSV}::ToStringJS()`);
      } else {
        this.w.emit(`ldstr ""`);
      }
      this.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.JSRegExp::.ctor(string, string)`);
      return;
    }

    this.emitExpression(expr.callee);

    // Build args array
    this.w.emit(`ldc.i4 ${expr.args.length}`);
    this.w.emit(`newarr [TsClr.Runtime]TsClr.Runtime.JSValue`);
    for (let i = 0; i < expr.args.length; i++) {
      this.w.emit(`dup`);
      this.w.emit(`ldc.i4 ${i}`);
      this.emitExpression(expr.args[i]);
      this.w.emit(`stelem.ref`);
    }

    this.w.emit(`ldnull`);
    this.w.emit(`callvirt instance ${JSV} ${JSV}::Construct(${JSV}[], ${JSV})`);
  }

  private emitPropertyAccess(expr: { object: IRExpression; property: string }): void {
    // Special case: console.log etc — resolve from global
    this.emitExpression(expr.object);
    this.w.emit(`ldstr "${escapeILString(expr.property)}"`);
    this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
    this.w.emit(`callvirt instance ${JSV} ${JSV}::Get(${JSV})`);
  }

  private emitAssignment(expr: { op: string; target: IRExpression; value: IRExpression }): void {
    if (expr.op === "=") {
      this.emitExpression(expr.value);
      this.w.emit(`dup`); // keep value on stack as expression result
      this.emitStoreTarget(expr.target);
    } else {
      // Compound assignment: target op= value → target = target op value
      const binaryOp = expr.op.slice(0, -1); // "+=" → "+"
      this.emitExpression(expr.target);
      this.emitExpression(expr.value);
      const runtimeOps: Record<string, string> = {
        "+": "Add", "-": "Subtract", "*": "Multiply", "/": "Divide", "%": "Remainder",
      };
      this.w.emit(`call ${JSV} ${JSRT}::${runtimeOps[binaryOp]}(${JSV}, ${JSV})`);
      this.w.emit(`dup`);
      this.emitStoreTarget(expr.target);
    }
  }

  private emitStoreTarget(target: IRExpression): void {
    if (target.kind === "Identifier") {
      // Check if this is a closure-captured variable that we write via env
      if (this.readsClosure.includes(target.name)) {
        this.emitClosureWrite(target.name);
        return;
      }
      if (this.locals.has(target.name)) {
        this.emitStoreLocal(target.name);
        // Also update closure env if variable is captured by inner functions
        if (this.capturedVars.has(target.name) && this.locals.has("$env")) {
          this.emitLoadLocal("$env");
          this.w.emit(`ldc.i4 ${this.capturedVars.get(target.name)}`);
          this.emitLoadLocal(target.name);
          this.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
        }
      } else if (this.moduleVarNames.has(target.name)) {
        this.w.emit(`stsfld ${JSV} ${this.currentModuleClass}::${sanitizeName(target.name)}`);
      }
    } else if (target.kind === "PropertyAccess") {
      // Need: obj, key, value on stack
      // But value is already on stack. Need to store it, set up obj.Set(key, value), then restore
      const tmp = "$store_tmp_" + this.w.newLabel("");
      if (!this.locals.has(tmp)) this.addLocal(tmp, JSV);
      this.emitStoreLocal(tmp);
      this.emitExpression(target.object);
      this.w.emit(`ldstr "${escapeILString(target.property)}"`);
      this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
      this.emitLoadLocal(tmp);
      this.w.emit(`callvirt instance bool ${JSV}::Set(${JSV}, ${JSV})`);
      this.w.emit(`pop`);
    } else if (target.kind === "ElementAccess") {
      const tmp = "$store_tmp_" + this.w.newLabel("");
      if (!this.locals.has(tmp)) this.addLocal(tmp, JSV);
      this.emitStoreLocal(tmp);
      this.emitExpression(target.object);
      this.emitExpression(target.index);
      this.emitLoadLocal(tmp);
      this.w.emit(`callvirt instance bool ${JSV}::Set(${JSV}, ${JSV})`);
      this.w.emit(`pop`);
    }
  }

  private emitConditional(expr: { condition: IRExpression; consequent: IRExpression; alternate: IRExpression }): void {
    const altLabel = this.w.newLabel("COND_ALT");
    const endLabel = this.w.newLabel("COND_END");

    this.emitExpression(expr.condition);
    this.emitToBoolean();
    this.w.emit(`brfalse ${altLabel}`);
    this.emitExpression(expr.consequent);
    this.w.emit(`br ${endLabel}`);
    this.w.emit(`${altLabel}:`);
    this.emitExpression(expr.alternate);
    this.w.emit(`${endLabel}:`);
  }

  private emitLogical(expr: { op: "&&" | "||" | "??"; left: IRExpression; right: IRExpression }): void {
    const shortCircuit = this.w.newLabel("SHORT");

    this.emitExpression(expr.left);
    this.w.emit(`dup`);

    if (expr.op === "&&") {
      this.emitToBoolean();
      this.w.emit(`brfalse ${shortCircuit}`);
    } else if (expr.op === "||") {
      this.emitToBoolean();
      this.w.emit(`brtrue ${shortCircuit}`);
    } else { // ??
      this.w.emit(`callvirt instance bool ${JSV}::get_IsNullOrUndefined()`);
      this.w.emit(`brfalse ${shortCircuit}`);
    }

    this.w.emit(`pop`); // discard left
    this.emitExpression(expr.right);
    this.w.emit(`${shortCircuit}:`);
  }

  private emitObjectLiteral(expr: { properties: Array<{ key: string | IRExpression; value: IRExpression; isComputed: boolean; isSpread: boolean }> }): void {
    this.w.emit(`call class ${REALM} ${REALM}::get_Current()`);
    this.w.emit(`callvirt instance ${JSOBJ} ${REALM}::CreateObject()`);

    // Collect getters/setters by property name so we can pair them
    const accessors = new Map<string, { getter?: any; setter?: any }>();
    const normalProps: typeof expr.properties = [];

    for (const prop of expr.properties) {
      if (typeof prop.key === "string" && prop.key.startsWith("$getter$")) {
        const name = prop.key.slice(8);
        if (!accessors.has(name)) accessors.set(name, {});
        accessors.get(name)!.getter = prop.value;
      } else if (typeof prop.key === "string" && prop.key.startsWith("$setter$")) {
        const name = prop.key.slice(8);
        if (!accessors.has(name)) accessors.set(name, {});
        accessors.get(name)!.setter = prop.value;
      } else {
        normalProps.push(prop);
      }
    }

    for (const prop of normalProps) {
      if (prop.isSpread) {
        // Object spread: {...obj} → copy all properties from source to target
        this.w.emit(`dup`);
        this.emitExpression(prop.value);
        this.w.emit(`call void ${JSRT}::CopyProperties(${JSOBJ}, ${JSV})`);
        continue;
      }
      this.w.emit(`dup`);
      if (typeof prop.key === "string") {
        this.w.emit(`ldstr "${escapeILString(prop.key)}"`);
        this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
      } else {
        this.emitExpression(prop.key);
      }
      this.emitExpression(prop.value);
      this.w.emit(`callvirt instance bool ${JSV}::Set(${JSV}, ${JSV})`);
      this.w.emit(`pop`);
    }

    // Emit accessor properties via DefineAccessor runtime call
    for (const [name, acc] of accessors) {
      this.w.emit(`dup`); // dup object
      this.w.emit(`ldstr "${escapeILString(name)}"`);
      if (acc.getter) {
        this.emitExpression(acc.getter);
      } else {
        this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
      }
      if (acc.setter) {
        this.emitExpression(acc.setter);
      } else {
        this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
      }
      this.w.emit(`call void ${JSRT}::DefineAccessor(${JSV}, string, ${JSV}, ${JSV})`);
    }
  }

  private emitArrayLiteral(expr: { elements: (IRExpression | null)[] }): void {
    this.w.emit(`call class ${REALM} ${REALM}::get_Current()`);
    this.w.emit(`callvirt instance ${JSARR} ${REALM}::CreateArray()`);

    for (const elem of expr.elements) {
      this.w.emit(`dup`);
      if (elem && elem.kind === "Spread") {
        // Spread: concat all elements from the source array
        this.emitExpression(elem.argument);
        this.w.emit(`call void ${JSRT}::SpreadIntoArray(${JSARR}, ${JSV})`);
      } else if (elem) {
        this.emitExpression(elem);
        this.w.emit(`callvirt instance void [TsClr.Runtime]TsClr.Runtime.JSArray::Push(${JSV})`);
      } else {
        this.w.emit(`ldsfld ${JSV} [TsClr.Runtime]TsClr.Runtime.JSValue::Undefined`);
        this.w.emit(`callvirt instance void [TsClr.Runtime]TsClr.Runtime.JSArray::Push(${JSV})`);
      }
    }
  }

  private emitFunctionExpression(expr: { name: string | null; params: IRParam[]; body: IRStatement[]; isArrow: boolean; closureCaptures: string[] }): void {
    const lambdaName = `$lambda_${expr.name ?? ""}_${this.functionCounter++}`;

    // Build closure slot map for this lambda: captures → slot indices in parent env
    let lambdaSlotMap: Map<string, number> | undefined;
    if (expr.closureCaptures && expr.closureCaptures.length > 0) {
      lambdaSlotMap = new Map();
      for (const name of expr.closureCaptures) {
        if (this.capturedVars.has(name)) {
          lambdaSlotMap.set(name, this.capturedVars.get(name)!);
        }
      }
    }

    this.pendingFunctions.push({
      name: lambdaName,
      decl: {
        kind: "FunctionDecl",
        name: lambdaName,
        params: expr.params,
        body: expr.body,
        isArrow: expr.isArrow,
        isGenerator: false, isAsync: false,
        closureCaptures: expr.closureCaptures || [],
        strategy: DYNAMIC,
      },
      closureSlotMap: lambdaSlotMap,
    });

    const hasClosure = expr.closureCaptures && expr.closureCaptures.length > 0 && this.capturedVars.size > 0;

    // Create the JSFunction
    this.w.emit(`ldnull`);
    this.w.emit(`ldftn ${JSV} ${this.currentModuleClass}::${sanitizeName(lambdaName)}(${JSV}, ${JSV}[])`);
    this.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
    this.w.emit(`ldstr "${escapeILString(expr.name ?? "")}"`);
    this.w.emit(`ldc.i4 ${expr.params.length}`);
    this.w.emit(`newobj instance void [TsClr.Runtime]TsClr.Runtime.JSFunction::.ctor(${FUNC3}, string, int32)`);

    // Set closure env on the JSFunction
    if (hasClosure) {
      this.w.emit(`dup`); // keep JSFunction on stack as return value
      this.emitLoadLocal("$env");
      this.w.emit(`callvirt instance void [TsClr.Runtime]TsClr.Runtime.JSFunction::set_ClosureEnv(${CLOSURE_ENV})`);
    }
  }

  private emitTemplateLiteral(expr: { quasis: string[]; expressions: IRExpression[] }): void {
    // Build the string by concatenation
    this.w.emit(`ldstr "${escapeILString(expr.quasis[0])}"`);
    for (let i = 0; i < expr.expressions.length; i++) {
      this.emitExpression(expr.expressions[i]);
      this.w.emit(`callvirt instance string ${JSV}::ToStringJS()`);
      this.w.emit(`call string [System.Runtime]System.String::Concat(string, string)`);
      if (expr.quasis[i + 1]) {
        this.w.emit(`ldstr "${escapeILString(expr.quasis[i + 1])}"`);
        this.w.emit(`call string [System.Runtime]System.String::Concat(string, string)`);
      }
    }
    this.w.emit(`newobj instance void ${JSSTR}::.ctor(string)`);
  }

  // === Helpers ===

  private emitToBoolean(): void {
    this.w.emit(`callvirt instance bool ${JSV}::ToBoolean()`);
  }

  private addLocal(name: string, type: string): number {
    const idx = this.localCount++;
    this.locals.set(name, idx);
    this.currentLocals.push(type);
    return idx;
  }

  private emitLoadLocal(name: string): void {
    const idx = this.locals.get(name);
    if (idx === undefined) throw new Error(`Unknown local: ${name}`);
    this.w.emit(`ldloc ${idx}`);
  }

  private emitStoreLocal(name: string): void {
    const idx = this.locals.get(name);
    if (idx === undefined) throw new Error(`Unknown local: ${name}`);
    this.w.emit(`stloc ${idx}`);
  }

  private emitLoadLocalRaw(name: string): void {
    this.emitLoadLocal(name);
  }

  private emitStoreLocalRaw(name: string): void {
    this.emitStoreLocal(name);
  }

  private prescanLocals(stmts: IRStatement[]): void {
    for (const stmt of stmts) {
      if (stmt.kind === "VarDecl") {
        // Skip module-level vars — they use static fields, not locals
        if (this.moduleVarNames.has(stmt.name)) continue;
        if (!this.locals.has(stmt.name)) {
          this.addLocal(stmt.name, JSV);
        }
      } else if (stmt.kind === "Block") {
        this.prescanLocals(stmt.body);
      } else if (stmt.kind === "For" && stmt.init) {
        this.prescanLocals([stmt.init]);
      } else if (stmt.kind === "ForOf") {
        if (!this.locals.has(stmt.variable)) {
          this.addLocal(stmt.variable, JSV);
        }
      } else if (stmt.kind === "TryCatchFinally" && stmt.catchParam) {
        if (!this.locals.has(stmt.catchParam)) {
          this.addLocal(stmt.catchParam, JSV);
        }
      } else if (stmt.kind === "FunctionDecl") {
        if (!this.locals.has(stmt.name)) {
          this.addLocal(stmt.name, JSV);
        }
      }
    }
  }

  /**
   * Find variables in the current scope that are captured by inner functions.
   * Populates this.capturedVars with name → slot index.
   */
  private findCapturedVarsInBody(body: IRStatement[]): void {
    let slotIndex = 0;
    const findInStatements = (stmts: IRStatement[]) => {
      for (const stmt of stmts) {
        this.findCapturesInStatement(stmt, (name) => {
          if (!this.capturedVars.has(name)) {
            this.capturedVars.set(name, slotIndex++);
          }
        });
      }
    };
    findInStatements(body);
  }

  private findCapturesInStatement(stmt: IRStatement, addCapture: (name: string) => void): void {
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

  private findCapturesInExpression(expr: IRExpression, addCapture: (name: string) => void): void {
    if (expr.kind === "Function") {
      // This inner function's closureCaptures are variables we need to promote
      for (const name of expr.closureCaptures) {
        addCapture(name);
      }
    }
    // Recurse into sub-expressions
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
