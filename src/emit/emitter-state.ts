/**
 * Shared mutable state for the CIL emitter.
 * All sub-emitters (statement, expression, function, class) operate on this state.
 */

import { ILWriter } from "./il-writer";
import { JSV, CLOSURE_ENV } from "./constants";
import type { IRExpression, IRFunctionDecl } from "../ir/nodes";
import { escapeILString, sanitizeName } from "./il-writer";
import { JSSTR, JSNUM, JSOBJ, REALM, FUNC3 } from "./constants";

export class EmitterState {
  w: ILWriter = new ILWriter();
  assemblyName: string;
  currentModuleClass = "";
  moduleVarNames = new Set<string>();
  isInModuleInit = false;

  // Local variable tracking
  locals: Map<string, number> = new Map();
  localCount = 0;
  currentLocals: string[] = [];
  currentMaxStack = 16;

  // Function management
  functionCounter = 0;
  pendingFunctions: { name: string; decl: IRFunctionDecl; closureSlotMap?: Map<string, number> }[] = [];

  // Closure state
  capturedVars: Map<string, number> = new Map();
  readsClosure: string[] = [];
  closureSlotMap: Map<string, number> = new Map();
  pendingClosureSlotMap: Map<string, number> | undefined;

  // Class state
  currentSuperClassName: string | null = null;

  // Import bindings
  importBindings: Map<string, { moduleClass: string; exportName: string }> = new Map();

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

  hasLocal(name: string): boolean {
    return this.locals.has(name);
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

  ensureLocal(name: string, type: string): void {
    if (!this.locals.has(name)) this.addLocal(name, type);
  }

  nextFunctionId(): number {
    return this.functionCounter++;
  }

  addPendingFunction(name: string, decl: IRFunctionDecl, closureSlotMap?: Map<string, number>): void {
    this.pendingFunctions.push({ name, decl, closureSlotMap });
  }

  // === Helpers ===

  emitToBoolean(): void {
    this.w.emit(`callvirt instance bool ${JSV}::ToBoolean()`);
  }

  /** Sync a local variable's value to the closure env */
  syncVarToEnv(name: string): void {
    this.loadLocal("$env");
    this.w.emit(`ldc.i4 ${this.capturedVars.get(name)}`);
    this.loadLocal(name);
    this.w.emit(`callvirt instance void ${CLOSURE_ENV}::Set(int32, ${JSV})`);
  }

  /** Prescan statements for local variable declarations */
  prescanLocals(stmts: Array<{ kind: string; name?: string; body?: any[]; init?: any; variable?: string; catchParam?: string | null }>): void {
    for (const stmt of stmts) {
      if (stmt.kind === "VarDecl" && stmt.name) {
        if (this.moduleVarNames.has(stmt.name)) continue;
        if (!this.locals.has(stmt.name)) {
          this.addLocal(stmt.name, JSV);
        }
      } else if (stmt.kind === "Block" && stmt.body) {
        this.prescanLocals(stmt.body);
      } else if (stmt.kind === "For" && stmt.init) {
        this.prescanLocals([stmt.init]);
      } else if (stmt.kind === "ForOf" && stmt.variable) {
        if (!this.locals.has(stmt.variable)) {
          this.addLocal(stmt.variable, JSV);
        }
      } else if (stmt.kind === "TryCatchFinally" && stmt.catchParam) {
        if (!this.locals.has(stmt.catchParam)) {
          this.addLocal(stmt.catchParam, JSV);
        }
      } else if (stmt.kind === "FunctionDecl" && stmt.name) {
        if (!this.locals.has(stmt.name)) {
          this.addLocal(stmt.name, JSV);
        }
      }
    }
  }

  /** Reset local state for a new method body */
  resetLocals(): void {
    this.locals = new Map();
    this.localCount = 0;
    this.currentLocals = [];
  }

  /** Save and restore closure state */
  saveClosureState(): { capturedVars: Map<string, number>; readsClosure: string[]; closureSlotMap: Map<string, number> } {
    return {
      capturedVars: this.capturedVars,
      readsClosure: this.readsClosure,
      closureSlotMap: this.closureSlotMap,
    };
  }

  restoreClosureState(state: { capturedVars: Map<string, number>; readsClosure: string[]; closureSlotMap: Map<string, number> }): void {
    this.capturedVars = state.capturedVars;
    this.readsClosure = state.readsClosure;
    this.closureSlotMap = state.closureSlotMap;
  }
}
