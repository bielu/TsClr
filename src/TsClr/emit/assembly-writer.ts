/**
 * Assembly scaffolding and module emission handler.
 * Extracted from emitter.ts — pure mechanical refactoring.
 */

import type { IRModule, IRStatement, IRExpression, IRExport } from "../ir/nodes";
import { callParts, CJS_EXPORTS, CJS_MODULE, DYNAMIC } from "../ir/nodes";
import { ILWriter, emitLinkedImport, emitNativeImport, escapeILString, isNodeBuiltin, sanitizeName } from "./il-writer";
import { JSV, JSOBJ, JSSTR, JSRT, REALM, FUNC3, CLOSURE_ENV, BOOTSTRAPPER, TSCLR_CONFIG } from "./constants";
import { EmitState, expectedArgumentCount } from "./emit-state";
import { FunctionWriter } from "./function-writer";
import { ClassWriter } from "./class-writer";
import { findCapturedVars } from "./closure-analysis";
import { collectDeclarations, defaultsAndBody, moduleVariables } from "../lowering/scopes";
import { ModuleClassRegistration } from "./module-class-registration";

/** Check if a specifier is an external npm package (not a relative path, not a node built-in) */
function isExternalNpmPackage(specifier: string): boolean {
  if (specifier.startsWith("./") || specifier.startsWith("../") || specifier.startsWith("/")) return false;
  if (isNodeBuiltin(specifier) || specifier.startsWith("node:")) return false;
  // Bare specifiers that aren't Node built-ins are npm packages
  return true;
}

export class AssemblyWriter {
  private classWriter: ClassWriter;

  constructor(private s: EmitState, private functionWriter: FunctionWriter) {
    this.classWriter = new ClassWriter(s);
  }

  emitAssemblyHeader(): void {
    this.s.w.emit(`.assembly extern System.Runtime`);
    this.s.w.emit(`{`);
    this.s.w.emit(`  .publickeytoken = (B0 3F 5F 7F 11 D5 0A 3A)`);
    this.s.w.emit(`}`);
    this.s.w.emitBlank();
    this.s.w.emit(`.assembly extern System.Console`);
    this.s.w.emit(`{`);
    this.s.w.emit(`  .publickeytoken = (B0 3F 5F 7F 11 D5 0A 3A)`);
    this.s.w.emit(`}`);
    this.s.w.emitBlank();
    this.s.w.emit(`.assembly extern TsClr.Runtime { }`);
    this.s.w.emit(`.assembly extern TsClr.Node { }`);
    this.s.w.emit(`.assembly extern TsClr.Extensions.PackageShims { }`);
    if (this.s.linked) this.s.w.emit(`.assembly extern ${sanitizeName(this.s.linked.assemblyName)} { .ver 1:0:0:0 }`);
    this.s.w.emitBlank();
    this.s.w.emit(`.assembly ${sanitizeName(this.s.assemblyName)}`);
    this.s.w.emit(`{`);
    this.s.w.emit(`  .ver 1:0:0:0`);
    this.s.w.emit(`}`);
    this.s.w.emitBlank();
    this.s.w.emit(`.module ${sanitizeName(this.s.assemblyName)}.dll`);
    this.s.w.emitBlank();
  }

  private exportedNames(module: string): Set<string> {
    return new Set((this.s.modules as IRModule[]).find(m => m.name === module)?.exports.map(e => e.exported));
  }

  emitModule(mod: IRModule): void {
    const className = this.moduleClassName(mod.name);

    this.s.w.emit(`.class public abstract sealed auto ansi ${sanitizeName(className)}`);
    this.s.w.emit(`  extends [System.Runtime]System.Object`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    // Mark as compiled module for runtime discovery
    this.s.w.emit(`.custom instance void [TsClr.Runtime]TsClr.Runtime.CompiledModuleAttribute::.ctor() = (01 00 00 00)`);

    // Static fields for module-level variables
    const variables = moduleVariables(mod.body);
    const moduleVars = variables.map(v => v.name);
    // Track let/const vars that need TDZ initialization
    const tdzVars = variables.filter(v => v.isLexical).map(v => v.name);
    this.s.moduleTDZVars = new Set(tdzVars);
    for (const stmt of mod.body) {
      if (stmt.kind === "FunctionDecl" && !moduleVars.includes(stmt.name)) {
        moduleVars.push(stmt.name);
      }
      if (stmt.kind === "ClassDecl" && !moduleVars.includes(stmt.name)) {
        moduleVars.push(stmt.name);
      }
    }
    const capturedByClosures = this.findAllCapturedVarsInModule(mod.body);
    const funcAndClassNames = new Set<string>();
    for (const stmt of mod.body) {
      if (stmt.kind === "FunctionDecl") funcAndClassNames.add(stmt.name);
      if (stmt.kind === "ClassDecl") funcAndClassNames.add(stmt.name);
    }
    const filteredModuleVars = moduleVars.filter(v =>
      !capturedByClosures.has(v) || funcAndClassNames.has(v) || v === "module" || v === "exports"
    );
    this.s.moduleVarNames = new Set(filteredModuleVars);
    this.s.functionDeclNames = funcAndClassNames;
    this.s.moduleClassNames = new Set(mod.body.flatMap(s => s.kind === "ClassDecl" ? [s.name] : []));
    for (const v of filteredModuleVars) {
      this.s.w.emit(`.field public static ${JSV} ${sanitizeName(v)}`);
    }
    if (filteredModuleVars.length > 0) this.s.w.emitBlank();

    // Module initialization flag
    this.s.w.emit(`.field private static bool '$initialized'`);
    this.s.w.emitBlank();

    this.s.currentModuleClass = sanitizeName(className);

    this.s.requireTargets = new Map([...(mod.requires ?? [])].map(([specifier, { target, commonJs }]) =>
      [specifier, { moduleClass: this.moduleReference(this.moduleClassName(target)), commonJs }]));

    // Build import bindings for this module
    this.s.importBindings = new Map();
    for (const imp of mod.imports) {
      // Native modules and external npm packages resolve at runtime via ModuleResolver
      const isNative = !imp.target && (imp.source.startsWith("node:") || imp.source.startsWith("clr:")
        || isNodeBuiltin(imp.source) || isExternalNpmPackage(imp.source));
      // Resolve to actual class name using parent file context (ESM_RESOLVE)
      const resolved = imp.target ? this.moduleClassName(imp.target) : this.s.resolveModuleClass(imp.source, mod.fileName);
      const sourceModClass = this.moduleReference(resolved ?? this.moduleClassName(imp.source));

      const target = imp.target && this.s.modules.find(m => m.name === imp.target) as IRModule | undefined;
      const isCommonJs = !!target && target.exports.some(e => e.local === CJS_EXPORTS);
      for (const binding of imp.bindings) {
        const isMember = isCommonJs && binding.imported !== "default" && binding.imported !== "*";
        this.s.importBindings.set(binding.local, {
          moduleClass: sourceModClass,
          exportName: isMember ? "default" : binding.imported,
          member: isMember ? binding.imported : undefined,
          isNative,
          source: imp.source,
          members: binding.imported === "*" && imp.target && !isCommonJs ? this.exportedNames(imp.target) : undefined,
        });
      }
    }

    // Set module strict mode from IR (detected in lowering phase)
    this.s.isModuleStrict = mod.isStrict;

    // Emit functions declared at module level.
    // Deduplicate: when a function name appears multiple times (redeclaration),
    // only emit the last one (JS hoisting semantics — last declaration wins).
    const lastFuncDeclIndex = new Map<string, number>();
    for (let i = 0; i < mod.body.length; i++) {
      const stmt = mod.body[i];
      if (stmt.kind === "FunctionDecl") lastFuncDeclIndex.set(stmt.name, i);
    }
    for (let i = 0; i < mod.body.length; i++) {
      const stmt = mod.body[i];
      if (stmt.kind === "FunctionDecl") {
        if (lastFuncDeclIndex.get(stmt.name) !== i) continue; // skip earlier redeclarations
        this.s.functions.emitModuleFunction(stmt);
      } else if (stmt.kind === "ClassDecl") {
        this.classWriter.emitClassAsFunction(stmt);
      }
    }

    // $Initialize method (this may generate pending functions like lambdas)
    this.emitModuleInit(mod, moduleVars);

    // Emit any lambda/closure functions that were deferred
    while (this.s.pendingFunctions.length > 0) {
      const { name, decl, closureSlotMap } = this.s.pendingFunctions.shift()!;
      if (closureSlotMap) {
        this.s.pendingClosureSlotMap = closureSlotMap;
      }
      this.s.functions.emitModuleFunction({ ...decl, name });
      this.s.pendingClosureSlotMap = undefined;
    }

    // Emit deferred static fields (e.g., super class references for class expressions)
    for (const field of this.s.deferredStaticFields) {
      this.s.w.emit(field);
    }
    if (this.s.deferredStaticFields.length > 0) this.s.w.emitBlank();

    for (let i = 0; i < this.s.cachedSlotCount; i++) {
      this.s.w.emit(`.field private static int32 '$slot_${i}'`);
    }
    if (this.s.cachedSlotCount > 0) this.s.w.emitBlank();

    // Emit source map as a static string field
    // Also record $Initialize as the module-level entry
    this.s.sourceMap.set("$Initialize", `${mod.fileName}:1`);
    const sourceMapStr = [...this.s.sourceMap.entries()]
      .map(([k, v]) => `${k}=${v}`)
      .join(";");
    this.s.w.emit(`.field public static string '$SourceMap'`);
    this.s.w.emitBlank();

    // Static constructor to initialize $SourceMap
    this.s.w.emit(`.method private hidebysig specialname rtspecialname static void .cctor() cil managed`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    this.s.w.emit(`.maxstack 1`);
    this.s.w.emit(`ldstr "${escapeILString(sourceMapStr)}"`);
    this.s.w.emit(`stsfld string ${sanitizeName(className)}::'$SourceMap'`);
    // Initialize let/const module vars with TDZ sentinel
    for (const name of tdzVars) {
      this.s.w.emit(`ldsfld ${JSV} ${JSV}::TDZ`);
      this.s.w.emit(`stsfld ${JSV} ${sanitizeName(className)}::${sanitizeName(name)}`);
    }
    this.s.w.emit(`ret`);
    this.s.w.dedent();
    this.s.w.emit(`}`);
    this.s.w.emitBlank();

    // Export getters
    for (const exp of mod.exports) {
      this.emitExportGetter(exp, className);
    }
    this.emitNamespaceGetter(mod.exports, className);

    // Clear per-module state for next module
    this.s.sourceMap.clear();
    this.s.cachedSlotCount = 0;
    this.s.deferredStaticFields = [];
    this.s.sharedDelegateCount = 0;

    this.s.w.dedent();
    this.s.w.emit(`}`);
    this.s.w.emitBlank();
  }

  emitModuleInit(mod: IRModule, moduleVars: string[]): void {
    const className = this.moduleClassName(mod.name);
    this.s.currentModuleClass = sanitizeName(className);

    const parentWriter = this.s.w;
    const bodyWriter = new ILWriter();
    this.s.w = bodyWriter;

    this.s.locals = new Map();
    this.s.localCount = 0;
    this.s.currentLocals = [];
    this.s.staticNumberLocals = new Set();
    // The const names of one module must not reach the next (a class field initializer in a later module assigned to a `let` of the same name threw)
    this.s.constLocals = new Set();
    this.s.isInModuleInit = true; // Set before prescan so module vars don't get locals

    for (const stmt of mod.body) {
      if (stmt.kind !== "FunctionDecl" && stmt.kind !== "ClassDecl") {
        this.s.prescanLocals([stmt]);
      }
    }
    this.s.isInModuleInit = false; // Reset until actual init emission

    // Analyze captured vars for module-level closures
    this.s.capturedVars = new Map();
    this.s.readsClosure = [];
    this.s.closureSlotMap = new Map();
    const topLevelStmts = mod.body.filter(s => s.kind !== "FunctionDecl" && s.kind !== "ClassDecl");
    findCapturedVars(topLevelStmts, this.s.capturedVars);

    // If module-level code has captured vars, create a ClosureEnv
    if (this.s.capturedVars.size > 0) {
      this.s.addLocal("$env", CLOSURE_ENV);
      this.s.w.emit(`ldc.i4 ${this.s.capturedVars.size}`);
      this.s.w.emit(`ldnull`);
      this.s.w.emit(`newobj instance void ${CLOSURE_ENV}::.ctor(int32, ${CLOSURE_ENV})`);
      this.s.storeLocal("$env");
    }

    // Guard against double-init
    const alreadyInit = this.s.w.newLabel("ALREADY_INIT");
    this.s.w.emit(`ldsfld bool ${sanitizeName(className)}::'$initialized'`);
    this.s.w.emit(`brtrue ${alreadyInit}`);
    this.s.w.emit(`ldc.i4.1`);
    this.s.w.emit(`stsfld bool ${sanitizeName(className)}::'$initialized'`);
    this.s.w.emitBlank();

    // Register function declarations as module-level variables (before classes, for decorators)
    for (const stmt of mod.body) {
      if (stmt.kind === "FunctionDecl") {
        this.s.w.emit(`ldnull`);
        this.s.w.emit(`ldftn ${JSV} ${sanitizeName(className)}::${sanitizeName(stmt.name)}(${JSV}, ${JSV}[])`);
        this.s.w.emit(`newobj instance void ${FUNC3}::.ctor(object, native int)`);
        this.s.w.emit(`ldstr "${escapeILString(stmt.name)}"`);
        this.s.w.emit(`ldc.i4 ${expectedArgumentCount(stmt.params)}`);
        this.s.emitNewJSFunctionFromStack();
        this.s.emitCalleeFlag(stmt);
        if (stmt.isGenerator) this.s.emitMarkGenerator(!!stmt.isAsync);
        this.s.emitWrapObject();
        this.s.w.emit(`stsfld ${JSV} ${sanitizeName(className)}::${sanitizeName(stmt.name)}`);
      }
    }

    // Emit class declarations and top-level statements in source order.
    // Classes with computed property names must be registered at the point they
    // appear so computed key expressions can reference preceding variables.
    const classReg = new ModuleClassRegistration(this.s, className);
    this.s.isInModuleInit = true;
    this.s.allowFloat64Promotion = true;
    for (const stmt of mod.body) {
      if (stmt.kind === "FunctionDecl") {
        // Already registered above
        continue;
      } else if (stmt.kind === "ClassDecl") {
        classReg.emitClassRegistration(stmt as any);
      } else {
        this.s.statements.emit(stmt);
      }
    }
    this.s.isInModuleInit = false;

    this.s.w.emit(`${alreadyInit}:`);
    this.s.w.emit(`ret`);

    // Now write the method header with all locals
    this.s.w = parentWriter;
    this.s.w.emit(`.method public hidebysig static void '$Initialize'() cil managed`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    this.s.w.emit(`.maxstack ${this.s.stackBound(bodyWriter.toString().split("\n"))}`);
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
   * `import * as ns from "./module"` reads an object holding every export. It is made once, when it is first asked for; its
   * properties read the exports, so they are right also when an export changes later or has no value yet.
   */
  emitNamespaceGetter(exports: IRExport[], className: string): void {
    const field = `${JSV} ${sanitizeName(className)}::'$namespace'`;
    this.s.w.emit(`.field private static ${JSV} '$namespace'`);
    this.s.w.emit(`.field private static bool '$hasNamespace'`);
    this.s.w.emit(`.method public hidebysig static ${JSV}`);
    this.s.w.emit(`  ${sanitizeName("$GetExport$*")}() cil managed`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    this.s.w.emit(`.maxstack 5`);
    if (exports.some(e => e.local === CJS_EXPORTS)) {
      this.s.w.emit(`call ${JSV} ${sanitizeName(className)}::${sanitizeName("$GetExport$default")}()`);
      this.s.w.emit(`call ${JSV} ${JSRT}::CommonJsNamespace(${JSV})`);
      this.s.w.emit(`ret`);
      this.s.w.dedent();
      this.s.w.emit(`}`);
      this.s.w.emitBlank();
      return;
    }
    const make = this.s.w.newLabel("make");
    this.s.w.emit(`ldsfld bool ${sanitizeName(className)}::'$hasNamespace'`);
    this.s.w.emit(`brfalse ${make}`);
    this.s.w.emit(`ldsfld ${field}`);
    this.s.w.emit(`ret`);
    this.s.w.emit(`${make}:`);
    const names = new Set(exports.map(e => e.exported).sort()); // in the order the language gives them
    this.s.emitCreateObject(names.size);
    for (const name of names) {
      this.s.w.emit(`dup`);
      this.s.w.emit(`ldstr "${escapeILString(name)}"`);
      this.s.w.emit(`ldnull`);
      this.s.w.emit(`ldftn ${JSV} ${sanitizeName(className)}::${sanitizeName("$GetExport$" + name)}()`);
      this.s.w.emit(`newobj instance void class [System.Runtime]System.Func\`1<${JSV}>::.ctor(object, native int)`);
      this.s.w.emit(`call void [TsClr.Runtime]TsClr.Runtime.CilBinding.ModuleNamespace::Add(${JSOBJ}, string, class [System.Runtime]System.Func\`1<${JSV}>)`);
    }
    this.s.emitWrapObject();
    this.s.w.emit(`stsfld ${field}`);
    this.s.w.emit(`ldc.i4.1`);
    this.s.w.emit(`stsfld bool ${sanitizeName(className)}::'$hasNamespace'`);
    this.s.w.emit(`ldsfld ${field}`);
    this.s.w.emit(`ret`);
    this.s.w.dedent();
    this.s.w.emit(`}`);
    this.s.w.emitBlank();
  }

  emitExportGetter(exp: IRExport, className: string): void {
    this.s.w.emit(`.method public hidebysig static ${JSV}`);
    this.s.w.emit(`  ${sanitizeName("$GetExport$" + exp.exported)}() cil managed`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    this.s.w.emit(`.maxstack 4`);
    if (exp.local === CJS_EXPORTS) {
      // CommonJS: read module.exports at runtime
      this.s.w.emit(`ldsfld ${JSV} ${sanitizeName(className)}::${sanitizeName(this.s.moduleVarNames.has(CJS_MODULE) ? CJS_MODULE : "module")}`);
      this.s.w.emit(`ldstr "exports"`);
      this.s.w.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
    } else if (this.s.importBindings.has(exp.local)) {
      // Re-export of an import: resolve from the source module
      const binding = this.s.importBindings.get(exp.local)!;
      if (binding.isNative) {
        // Native/external module — resolve at runtime
        emitNativeImport(this.s.w, binding.source ?? exp.local, binding.exportName);
      } else {
        // Internal module — call $GetExport$ on source class
        emitLinkedImport(this.s.w, binding);
      }
    } else {
      // Direct local variable/field
      this.s.w.emit(`ldsfld ${JSV} ${sanitizeName(className)}::${sanitizeName(exp.local)}`);
    }
    this.s.w.emit(`ret`);
    this.s.w.dedent();
    this.s.w.emit(`}`);
    this.s.w.emitBlank();
  }

  emitEntryPoint(): void {

    this.s.w.emit(`.class public auto ansi beforefieldinit 'TsClr.EntryPoint'`);
    this.s.w.emit(`  extends [System.Runtime]System.Object`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    this.s.w.emit(`.method public hidebysig static void Main(string[] args) cil managed`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    this.s.w.emit(`.entrypoint`);
    this.s.w.emit(`.maxstack 4`);
    this.s.w.emit(`.locals init (`);
    this.s.w.emit(`  class ${BOOTSTRAPPER} bootstrapper`);
    this.s.w.emit(`)`);
    this.s.w.emitBlank();

    this.s.w.emit(`newobj instance void ${BOOTSTRAPPER}::.ctor()`);
    this.s.w.emit(`stloc.0`);
    this.s.w.emitBlank();

    this.s.w.emit(`ldloc.0`);
    this.s.w.emit(`ldarg.0`);

    this.s.w.emit(`ldnull`);
    this.s.w.emit(`ldftn void 'TsClr.EntryPoint'::'$InitializeAll'()`);
    this.s.w.emit(`newobj instance void [System.Runtime]System.Action::.ctor(object, native int)`);
    this.s.w.emitBlank();

    this.s.w.emit(`ldnull`);
    this.s.w.emitBlank();

    this.s.w.emit(`callvirt instance void ${BOOTSTRAPPER}::Main(`);
    this.s.w.emit(`  string[],`);
    this.s.w.emit(`  class [System.Runtime]System.Action,`);
    this.s.w.emit(`  class ${TSCLR_CONFIG}`);
    this.s.w.emit(`)`);
    this.s.w.emitBlank();

    this.s.w.emit(`ret`);
    this.s.w.dedent();
    this.s.w.emit(`}`);
    this.s.w.emitBlank();

    this.s.w.emit(`.method private hidebysig static void '$InitializeAll'() cil managed`);
    this.s.w.emit(`{`);
    this.s.w.indent();
    this.s.w.emit(`.maxstack 1`);
    // Topological sort: initialize dependencies before dependents
    const initOrder = this.s.keepModuleOrder ? this.s.modules : this.topologicalSort(this.s.modules);
    for (const mod of initOrder) {
      if (this.s.linked?.modules.has(mod.name)) continue; // its own assembly does
      const className = this.moduleClassName(mod.name);
      this.s.w.emit(`call void ${sanitizeName(className)}::'$Initialize'()`);
    }
    this.s.w.emit(`ret`);
    this.s.w.dedent();
    this.s.w.emit(`}`);

    this.s.w.dedent();
    this.s.w.emit(`}`);
    this.s.w.emitBlank();
  }

  /** Topological sort: dependencies before dependents */
  private topologicalSort(modules: IRModule[]): IRModule[] {
    const nameToMod = new Map<string, IRModule>();
    for (const m of modules) nameToMod.set(m.name, m);

    const visited = new Set<string>();
    const result: IRModule[] = [];

    const visit = (mod: IRModule) => {
      if (visited.has(mod.name)) return;
      visited.add(mod.name);
      // Visit dependencies first
      for (const imp of mod.imports) {
        const depName = imp.target ? this.moduleClassName(imp.target) : this.s.resolveModuleClass(imp.source, mod.fileName);
        if (depName) {
          // Find the module with this class name
          for (const m of modules) {
            if (this.moduleClassName(m.name) === depName && !visited.has(m.name)) {
              visit(m);
            }
          }
        }
      }
      result.push(mod);
    };

    for (const mod of modules) visit(mod);
    return result;
  }

  /** The class of a module as other modules name it, with the assembly if that is another one */
  private moduleReference(className: string): string {
    const { linked } = this.s;
    return (linked?.modules.has(className) ? `[${sanitizeName(linked.assemblyName)}]` : "") + sanitizeName(className);
  }

  moduleClassName(moduleName: string): string {
    // Module names are now fully qualified (e.g., "Hono.Router.RegExpRouter.Node")
    // Legacy names starting with "TsClr.Modules." pass through unchanged
    if (moduleName.includes(".")) return moduleName;
    // Fallback for bare names (backward compat)
    return `TsClr.Modules.${moduleName.replace(/[\/\\]/g, "_")}`;
  }

  /** Find all variable names that are captured by any closure in the module body */
  findAllCapturedVarsInModule(body: IRStatement[]): Set<string> {
    const captured = new Set<string>();
    const walk = (stmts: IRStatement[]) => {
      for (const stmt of stmts) {
        this.walkForCaptures(stmt, captured);
      }
    };
    walk(body);
    return captured;
  }

  walkForCaptures(stmt: IRStatement, captured: Set<string>): void {
    if (!stmt) return;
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

  walkExprForCaptures(expr: IRExpression, captured: Set<string>): void {
    if (expr.kind === "Function") {
      for (const c of expr.closureCaptures) captured.add(c);
      // Captures further in that name a parameter or local of this function are not captures of ours
      const nested = new Set<string>();
      for (const s of defaultsAndBody(expr)) this.walkForCaptures(s, nested);
      const own = new Set(expr.params.map(p => p.name));
      for (const s of expr.body) collectDeclarations(s, own);
      for (const c of nested) if (!own.has(c)) captured.add(c);
    }
    switch (expr.kind) {
      case "BinaryOp":
        this.walkExprForCaptures(expr.left, captured);
        this.walkExprForCaptures(expr.right, captured);
        break;
      case "Call":
        for (const e of callParts(expr)) this.walkExprForCaptures(e, captured);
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
}
