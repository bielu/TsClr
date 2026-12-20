/**
 * CIL Emitter: converts TsClr-IR to .il text.
 * Spec reference: 05-code-generation.md
 *
 * Thin orchestrator — delegates to handler classes for actual emission.
 */

import type { IRModule } from "../ir/nodes";
import { EmitState } from "./emit-state";
import { StatementWriter } from "./statement-writer";
import { ExpressionWriter } from "./expression-writer";
import { FunctionWriter } from "./function-writer";
import { AssemblyWriter } from "./assembly-writer";

export interface EmitResult {
  /** The assembly as text, joined when read */
  readonly il: string;
  /** The same, one line each, never joined */
  readonly ilLines: readonly string[];
  assemblyName: string;
}

export class CILEmitter {
  private s: EmitState;
  private assemblyWriter: AssemblyWriter;

  constructor(assemblyName: string, modules: IRModule[], keepModuleOrder = false, linked?: { assemblyName: string; files: ReadonlySet<string> }) {
    this.s = new EmitState(assemblyName);
    this.s.keepModuleOrder = keepModuleOrder;
    this.s.modules = modules;
    if (linked) this.s.linked = { assemblyName: linked.assemblyName, modules: new Set(modules.filter(m => linked.files.has(m.fileName)).map(m => m.name)) };

    // Create handler instances
    const statementWriter = new StatementWriter(this.s);
    const expressionWriter = new ExpressionWriter(this.s);
    const functionWriter = new FunctionWriter(this.s);
    this.assemblyWriter = new AssemblyWriter(this.s, functionWriter);

    // Wire cross-references through shared state
    this.s.statements = statementWriter;
    this.s.expressions = expressionWriter;
    this.s.functions = functionWriter;
  }

  emit(): EmitResult {
    this.assemblyWriter.emitAssemblyHeader();

    // Build module name lookup for cross-module references
    for (const mod of this.s.modules) {
      const className = this.assemblyWriter.moduleClassName(mod.name);
      // Map various forms of the module name to the class name
      this.s.moduleNameLookup.set(mod.name, className);
      if (mod.fileName) {
        // Absolute path map — the source of truth for resolution
        const abs = require("path").resolve(mod.fileName).replace(/\.(ts|js|tsx|jsx)$/, "");
        this.s.moduleFileMap.set(abs, className);
        this.s.moduleFileMap.set(abs.replace(/\\/g, "/"), className);
        // Also store in the legacy lookup for backward compat
        const base = mod.fileName.replace(/\.(ts|js|tsx|jsx)$/, "");
        this.s.moduleNameLookup.set(base, className);
        const parts = base.split(/[\/\\]/);
        this.s.moduleNameLookup.set(parts[parts.length - 1], className);
      }
    }

    for (const mod of this.s.modules) {
      if (this.s.linked?.modules.has(mod.name)) continue;
      this.assemblyWriter.emitModule(mod);
    }

    this.assemblyWriter.emitEntryPoint();
    const writer = this.s.w;
    return {
      // Joined only when read: the text of a large SDK is close to the longest string the engine can hold
      get il() { return writer.toString(); },
      ilLines: writer.getLines(),
      assemblyName: this.s.assemblyName,
    };
  }
}
