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
import { lowerAsync } from "./lower-async";
import { NativeTypes } from "./native-types";
import { linkModules, type ImportResolver } from "./link-modules";

function findCommonRoot(files: string[]): string {
  if (files.length === 0) return "";
  const parts = files.map(f => path.resolve(f).split(path.sep));
  const common: string[] = [];
  for (let i = 0; i < parts[0].length; i++) {
    const segment = parts[0][i];
    if (parts.every(p => p[i] === segment)) {
      common.push(segment);
    } else break;
  }
  return common.join(path.sep) || path.sep;
}

export interface CompileOptions {
  inputFiles: string[];
  assemblyName: string;
  outputDir: string;
  /** Map of npm package name → compiled assembly DLL name (e.g. "express" → "npmref-express-4.18.2.dll") */
  npmAssemblyMap?: Record<string, string>;
  /** Finds the file behind an import, so that packages compiled together are linked */
  resolveImport?: ImportResolver;
  /** Package name for namespace generation (from package.json "name" field) */
  packageName?: string;
  /** Rewrite async and generator functions into state machines (needs Babel) */
  lowerAsync?: boolean;
  /** inputFiles are already in evaluation order; do not re-sort module initialisation */
  keepModuleOrder?: boolean;
  /**
   * Do not type-check the whole program to collect TypeScript's diagnostics, which are only reported as warnings.
   * It saves about a seventh of the time of a large compile; the checker still answers the lowering's own queries.
   */
  skipTypeDiagnostics?: boolean;
}

/** Sanitize a name for use as a .NET identifier — preserve original casing */
function sanitizeModuleName(name: string): string {
  return name
    .replace(/^@/, "")         // strip npm scope @
    .replace(/[^a-zA-Z0-9_.-]/g, "_"); // replace invalid chars
}

export interface CompileResult {
  /** The assembly as text, joined when read (for a very large one write ilLines with writeIl instead) */
  readonly il: string;
  /** The same, one line each, never joined */
  readonly ilLines: readonly string[];
  assemblyName: string;
  modules: IRModule[];
  diagnostics: string[];
  /** Generated tsclr.imports.json content */
  importsJson: string;
}

/**
 * Writes the assembly text to a file in pieces. The text of a large SDK is close to the longest string the engine can hold,
 * so `result.il` may throw (RangeError: Invalid string length) where this does not.
 */
export function writeIl(file: string, result: Pick<CompileResult, "ilLines">): void {
  const fd = fs.openSync(file, "w");
  try {
    const lines = result.ilLines;
    const piece = 50000;
    for (let i = 0; i < lines.length; i += piece) {
      fs.writeSync(fd, lines.slice(i, i + piece).join("\n") + "\n");
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** TSCLR_TIMING=1 prints where the time of a compile goes, to stderr */
const timings = new Map<string, number>();
function timed<T>(name: string, work: () => T): T {
  if (!process.env.TSCLR_TIMING) return work();
  const start = performance.now();
  try {
    return work();
  } finally {
    timings.set(name, (timings.get(name) ?? 0) + performance.now() - start);
  }
}

function reportTimings(total: number): void {
  if (!process.env.TSCLR_TIMING) return;
  const lines = [...timings].sort((a, b) => b[1] - a[1]).map(([name, ms]) => `  ${(ms / 1000).toFixed(2).padStart(7)} s  ${name}`);
  process.stderr.write(`[compile ${(total / 1000).toFixed(1)} s]\n${lines.join("\n")}\n`);
  timings.clear();
}

export function compile(options: CompileOptions): CompileResult {
  const diagnostics: string[] = [];
  const compileStart = performance.now();

  // Phase 1: Parse, and ask TypeScript 7 for the types
  const sourceFiles = new Map<string, ts.SourceFile>();
  for (const inputFile of options.inputFiles) {
    let text = ts.sys.readFile(inputFile);
    if (text === undefined) continue; // reported below
    if (options.lowerAsync) {
      const original = text;
      try {
        text = timed("1 lowerAsync: rewrite async functions (Babel)", () => lowerAsync(inputFile, original));
      } catch (err: any) {
        // Without the rewrite an await would block the thread, so there is no output worth having
        throw new Error(`${inputFile}: async lowering failed: ${err.message}`, { cause: err });
      }
    }
    sourceFiles.set(inputFile, timed("1 parse", () => ts.createSourceFile(inputFile, text, ts.ScriptTarget.Latest, true)));
  }

  const hasJsFiles = options.inputFiles.some(f => f.endsWith(".js"));
  // Relax strict mode for JS files
  const types = timed("2 types: load the program", () => new NativeTypes([...sourceFiles.values()], { strict: !hasJsFiles }));
  try {
    timed("2 types: ask", () => types.collect());

    // Collect TS diagnostics (warnings only — don't fail on type errors for MVP)
    if (!options.skipTypeDiagnostics) diagnostics.push(...timed("2 types: diagnostics", () => types.diagnostics()));

    return lowerAndEmit(options, sourceFiles, types, diagnostics, compileStart);
  } finally {
    types.dispose();
  }
}

function lowerAndEmit(options: CompileOptions, sourceFiles: Map<string, ts.SourceFile>, types: NativeTypes, diagnostics: string[], compileStart: number): CompileResult {
  // Phase 2: Lower each source file to IR
  const lowerer = new AstToIR(types);
  const modules: IRModule[] = [];

  // Compute common root for unique module names (avoids collisions in multi-file packages)
  const commonRoot = options.inputFiles.length > 1
    ? findCommonRoot(options.inputFiles)
    : path.dirname(options.inputFiles[0]);

  // Package prefix for namespace — preserves original naming
  const packagePrefix = sanitizeModuleName(options.packageName || options.assemblyName);

  const usedModuleNames = new Set<string>();
  for (const inputFile of options.inputFiles) {
    const sourceFile = sourceFiles.get(inputFile);
    if (!sourceFile) {
      diagnostics.push(`Cannot find source file: ${inputFile}`);
      continue;
    }

    // Compute namespace-based module name: package.path.filename
    // Preserves original TypeScript naming — no case conversion
    const relPath = path.relative(commonRoot, inputFile);
    const baseName = relPath.replace(/\.(ts|js|tsx|jsx)$/, "");
    const segments = baseName.split(/[\/\\]/)
      .filter(s => s !== "dist" && s !== "src" && s !== "cjs" && s !== "esm" && s !== "lib") // strip common build dirs
      .map(seg => sanitizeModuleName(seg));
    // Dropping build dirs and extensions can give two files the same name
    const wanted = packagePrefix + "." + segments.join(".");
    let moduleName = wanted;
    for (let n = 2; usedModuleNames.has(moduleName); n++) moduleName = `${wanted}_${n}`;
    usedModuleNames.add(moduleName);
    const irModule = timed("3 lower to IR (AstToIR)", () => lowerer.lowerSourceFile(sourceFile, moduleName));
    timed("4 closure analysis", () => analyzeClosures(irModule));
    modules.push(irModule);
  }

  diagnostics.push(...timed("5 link modules", () => linkModules(modules, options.resolveImport)));

  // Phase 3: Emit CIL
  const emitter = new CILEmitter(options.assemblyName, modules, options.keepModuleOrder);
  const result = timed("6 emit IL", () => emitter.emit());

  // Phase 4: Generate import map (tsclr.imports.json)
  const importsConfig = timed("7 imports map", () => generateImportsConfig(options.assemblyName, modules, options.inputFiles, options.npmAssemblyMap));
  reportTimings(performance.now() - compileStart);

  return {
    get il() { return result.il; },
    ilLines: result.ilLines,
    assemblyName: result.assemblyName,
    modules,
    diagnostics,
    importsJson: JSON.stringify(importsConfig, null, 2),
  };
}

/** Generate tsclr.imports.json — maps import specifiers to resolved targets */
function generateImportsConfig(
  assemblyName: string,
  modules: IRModule[],
  inputFiles: string[],
  npmAssemblyMap?: Record<string, string>,
): Record<string, unknown> {
  const imports: Record<string, string> = {};
  const moduleInfos: Array<{ name: string; class: string; source: string }> = [];

  // Map module names to internal class references
  for (const mod of modules) {
    // Module names are now fully qualified (e.g., "MyApp.Index")
    const className = mod.name;
    moduleInfos.push({ name: mod.name, class: className, source: mod.fileName });

    // Add internal import mappings (relative imports resolve to internal modules)
    imports[`./${mod.name}`] = `internal:${className}`;
    imports[mod.name] = `internal:${className}`;
  }

  // Add import mappings from module imports
  for (const mod of modules) {
    for (const imp of mod.imports) {
      const specifier = imp.source;
      if (imp.target) {
        imports[specifier] = `internal:${imp.target}`;
      } else if (specifier.startsWith("./") || specifier.startsWith("../")) {
        // Relative import — find the matching module by filename
        const targetBase = specifier.replace(/^\.\//, "").replace(/\.\.\//g, "").replace(/\.(ts|js|tsx|jsx)$/, "");
        const matchMod = modules.find(m =>
          m.name.endsWith(sanitizeModuleName(targetBase)) || m.name.endsWith(sanitizeModuleName(targetBase.split("/").pop()!))
        );
        const targetClass = matchMod ? matchMod.name : mod.name; // fallback to self
        imports[specifier] = `internal:${targetClass}`;
      } else if (specifier.startsWith("clr:")) {
        // CLR namespace/type import — pass through as-is
        imports[specifier] = specifier;
      } else if (specifier.startsWith("node:") || isNodeBuiltin(specifier)) {
        // Node built-in
        imports[specifier] = `native:${specifier}`;
      } else if (npmAssemblyMap && npmAssemblyMap[specifier]) {
        // External npm package — compiled to a separate assembly
        imports[specifier] = `clr:${npmAssemblyMap[specifier]}`;
      } else {
        // External npm package — not yet compiled
        imports[specifier] = `clr:${specifier}.dll`;
      }
    }
  }

  const entryModule = modules.length > 0 ? modules[modules.length - 1].name : "";

  return {
    imports,
    assembly: assemblyName,
    entryModule,
    modules: moduleInfos,
  };
}

const NODE_BUILTINS = new Set([
  "fs", "path", "os", "http", "http2", "https", "net", "url", "crypto",
  "stream", "buffer", "events", "child_process", "worker_threads", "async_hooks",
  "util", "assert", "querystring", "zlib", "timers", "tty",
  "readline", "dns", "cluster", "dgram", "v8", "vm", "perf_hooks",
  "fs/promises",
  "timers/promises",
  "string_decoder",
  "tls",
]);

function isNodeBuiltin(specifier: string): boolean {
  return NODE_BUILTINS.has(specifier);
}
