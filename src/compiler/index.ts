/**
 * TsClr Compiler — top-level orchestrator.
 * Spec reference: 01-architecture.md
 */

import * as ts from "typescript";
import * as fs from "fs";
import * as path from "path";
import { AstToIR } from "../lowering/ast-to-ir";
import { analyzeClosures } from "../lowering/closure-analyzer";
import { CILEmitter, type EmitResult } from "../emit/emitter";
import type { IRModule } from "../ir/nodes";

export interface CompileOptions {
  inputFiles: string[];
  assemblyName: string;
  outputDir: string;
}

export interface CompileResult {
  il: string;
  assemblyName: string;
  modules: IRModule[];
  diagnostics: string[];
}

export function compile(options: CompileOptions): CompileResult {
  const diagnostics: string[] = [];

  // Phase 1: Parse and type-check via TypeScript Compiler API
  const program = ts.createProgram(options.inputFiles, {
    target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
  });

  const checker = program.getTypeChecker();

  // Collect TS diagnostics (warnings only — don't fail on type errors for MVP)
  for (const diag of ts.getPreEmitDiagnostics(program)) {
    if (diag.file && diag.start !== undefined) {
      const { line } = diag.file.getLineAndCharacterOfPosition(diag.start);
      diagnostics.push(
        `${diag.file.fileName}:${line + 1}: ${ts.flattenDiagnosticMessageText(diag.messageText, "\n")}`
      );
    }
  }

  // Phase 2: Lower each source file to IR
  const lowerer = new AstToIR(checker);
  const modules: IRModule[] = [];

  for (const inputFile of options.inputFiles) {
    const sourceFile = program.getSourceFile(inputFile);
    if (!sourceFile) {
      diagnostics.push(`Cannot find source file: ${inputFile}`);
      continue;
    }

    const moduleName = path.basename(inputFile, path.extname(inputFile));
    const irModule = lowerer.lowerSourceFile(sourceFile, moduleName);
    analyzeClosures(irModule);
    modules.push(irModule);
  }

  // Phase 3: Emit CIL
  const emitter = new CILEmitter(options.assemblyName, modules);
  const result = emitter.emit();

  return {
    il: result.il,
    assemblyName: result.assemblyName,
    modules,
    diagnostics,
  };
}
