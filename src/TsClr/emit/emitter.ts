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
  il: string;
  assemblyName: string;
}

export class CILEmitter {
  private s: EmitState;
  private assemblyWriter: AssemblyWriter;

  constructor(assemblyName: string, modules: IRModule[]) {
    this.s = new EmitState(assemblyName);
    this.s.modules = modules;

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

    for (const mod of this.s.modules) {
      this.assemblyWriter.emitModule(mod);
    }

    this.assemblyWriter.emitEntryPoint();
    return { il: this.s.w.toString(), assemblyName: this.s.assemblyName };
  }
}
