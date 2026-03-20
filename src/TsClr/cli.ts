#!/usr/bin/env node
/**
 * TsClr CLI — compile TypeScript to .NET CIL executables.
 *
 * Usage:
 *   tsclr build                      # compile from package.json (name → assembly name)
 *   tsclr build src/index.ts         # compile a file (filename → assembly name)
 *   tsclr run                        # compile + run from package.json
 *   tsclr run src/index.ts           # compile + run a file
 *
 * Spec reference: 01-architecture.md §1
 */

import { Command } from "commander";
import * as fs from "fs";
import * as path from "path";
import { execSync } from "child_process";
import { compile } from "./compiler";

const RUNTIME_PROJECT = path.resolve(__dirname, "../TsClr.Runtime/TsClr.Runtime.csproj");
const NODE_PROJECT = path.resolve(__dirname, "../TsClr.Node/TsClr.Node.csproj");
const PACKAGE_SHIMS_PROJECT = path.resolve(__dirname, "../TsClr.Extensions.PackageShims/TsClr.Extensions.PackageShims.csproj");

interface NpmDependency {
  name: string;
  version: string;
  entryFile: string;
  packageDir: string;
}

interface ResolvedTarget {
  files: string[];
  assemblyName: string;
  npmDeps?: NpmDependency[];
  projectDir?: string;
}

/**
 * Resolve the compilation target.
 *
 * If the target is a package.json (or a directory containing one):
 *   - entry file comes from "main" / "module" / "exports" / fallback to src/index.ts
 *   - assembly name comes from the "name" field
 *
 * If the target is a .ts/.js file:
 *   - that file is compiled directly
 *   - assembly name is the filename without extension
 */
function resolveTarget(targets: string[]): ResolvedTarget {
  // No targets → look for package.json in cwd
  if (targets.length === 0) {
    return resolveFromPackageJson(process.cwd());
  }

  const target = targets[0];
  const resolved = path.resolve(target);

  // Target is a package.json file
  if (path.basename(resolved) === "package.json" && fs.existsSync(resolved)) {
    return resolveFromPackageJson(path.dirname(resolved));
  }

  // Target is a directory containing package.json
  if (fs.statSync(resolved).isDirectory() && fs.existsSync(path.join(resolved, "package.json"))) {
    return resolveFromPackageJson(resolved);
  }

  // Target is a source file (or multiple files)
  const files = targets.map(f => path.resolve(f));
  const assemblyName = path.basename(files[0], path.extname(files[0]));
  return { files, assemblyName };
}

function resolveFromPackageJson(dir: string): ResolvedTarget {
  const pkgPath = path.join(dir, "package.json");
  if (!fs.existsSync(pkgPath)) {
    console.error(`Error: No package.json found in ${dir}`);
    process.exit(1);
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));

  // Assembly name from package name
  const assemblyName = pkg.name
    ? String(pkg.name).replace(/^@[^/]+\//, "").replace(/[^a-zA-Z0-9._-]/g, "_")
    : path.basename(dir);

  // Entry file: try "main", "module", then common defaults
  const candidates = [
    pkg.main,
    pkg.module,
    "src/index.ts",
    "src/index.js",
    "index.ts",
    "index.js",
  ].filter(Boolean);

  let entryFile: string | null = null;
  for (const candidate of candidates) {
    const full = path.resolve(dir, candidate);
    if (fs.existsSync(full)) {
      entryFile = full;
      break;
    }
  }

  if (!entryFile) {
    console.error(`Error: Could not find entry file. Tried: ${candidates.join(", ")}`);
    console.error(`Set "main" in ${pkgPath} to your entry file.`);
    process.exit(1);
  }

  console.log(`[tsclr] Project: ${pkg.name ?? dir}`);
  console.log(`[tsclr] Entry:   ${path.relative(dir, entryFile)}`);

  // Detect npm dependencies
  const npmDeps = detectNpmDependencies(dir, pkg);

  return { files: [entryFile], assemblyName, npmDeps, projectDir: dir };
}

function detectNpmDependencies(projectDir: string, pkg: any): NpmDependency[] {
  const deps: NpmDependency[] = [];
  const allDeps = { ...pkg.dependencies };

  for (const [name, version] of Object.entries(allDeps)) {
    const pkgDir = path.join(projectDir, "node_modules", name);
    const pkgJsonPath = path.join(pkgDir, "package.json");

    if (!fs.existsSync(pkgJsonPath)) continue;

    const depPkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf-8"));
    const main = depPkg.main || depPkg.module || "index.js";
    const entryFile = path.resolve(pkgDir, main);

    if (!fs.existsSync(entryFile)) continue;

    deps.push({
      name,
      version: depPkg.version || String(version),
      entryFile,
      packageDir: pkgDir,
    });
  }

  return deps;
}

/**
 * Bundle an npm package's internal files into a single self-contained JS module.
 * Follows relative require() calls and inlines all dependencies.
 * Returns the bundled source as a string.
 */
const CLI_NODE_BUILTINS = new Set([
  "fs", "path", "os", "http", "https", "net", "url", "crypto", "stream",
  "buffer", "events", "child_process", "worker_threads", "util", "assert",
  "querystring", "zlib", "timers", "tty", "readline", "dns", "cluster",
  "dgram", "v8", "vm", "perf_hooks", "fs/promises", "timers/promises",
  "string_decoder", "tls", "constants", "module", "process",
]);

// Packages that have built-in compatible implementations in TsClr.Node.
// The bundler will skip these and leave them as runtime require() calls.
const BUILTIN_COMPATIBLE_PACKAGES = new Set([
  "debug",
  "get-intrinsic",
  "call-bind",
  "call-bind-apply-helpers",
  "call-bound",
  "es-errors",
  "es-errors/type",
  "es-errors/range",
  "es-errors/syntax",
  "es-errors/ref",
  "es-errors/eval",
  "es-errors/uri",
  "mime-types",
  "mime-db",
  "depd",
  "setprototypeof",
  "statuses",
  "inherits",
  "toidentifier",
  "http-errors",
  "proxy-addr",
  "on-finished",
  "once",
  "wrappy",
  "ee-first",
]);

function isNodeBuiltin(specifier: string): boolean {
  return CLI_NODE_BUILTINS.has(specifier) || specifier.startsWith("node:");
}

function hasBuiltinCompat(specifier: string): boolean {
  return BUILTIN_COMPATIBLE_PACKAGES.has(specifier);
}

function bundleNpmPackage(entryFile: string, packageDir: string): string {
  const modules = new Map<string, string>(); // resolved path → source
  const moduleIds = new Map<string, number>(); // resolved path → numeric id
  let nextId = 0;

  // Find the root node_modules directory (walk up from packageDir)
  function findNodeModules(from: string): string[] {
    const dirs: string[] = [];
    let dir = from;
    while (dir !== path.dirname(dir)) {
      const nm = path.join(dir, "node_modules");
      if (fs.existsSync(nm)) dirs.push(nm);
      dir = path.dirname(dir);
    }
    return dirs;
  }

  function resolveRequire(from: string, specifier: string): string | null {
    // Skip Node built-ins and packages with built-in compatible implementations
    if (isNodeBuiltin(specifier) || specifier.startsWith("node:") || hasBuiltinCompat(specifier)) return null;

    const dir = path.dirname(from);

    // Relative require: ./foo or ../foo
    if (specifier.startsWith("./") || specifier.startsWith("../")) {
      const candidates = [
        path.resolve(dir, specifier),
        path.resolve(dir, specifier + ".js"),
        path.resolve(dir, specifier + ".json"),
        path.resolve(dir, specifier, "index.js"),
      ];
      for (const c of candidates) {
        if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
      }
      return null;
    }

    // Bare specifier (npm package): resolve from node_modules
    const nodeModulesDirs = findNodeModules(dir);
    for (const nmDir of nodeModulesDirs) {
      // Try as a package (with package.json)
      const pkgDir = path.join(nmDir, specifier);
      const pkgJsonPath = path.join(pkgDir, "package.json");
      if (fs.existsSync(pkgJsonPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf-8"));
        const main = pkg.main || pkg.module || "index.js";
        const candidates = [
          path.resolve(pkgDir, main),
          path.resolve(pkgDir, main + ".js"),
          path.resolve(pkgDir, "index.js"),
        ];
        for (const c of candidates) {
          if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
        }
      }
      // Try as a direct file
      const direct = path.join(nmDir, specifier + ".js");
      if (fs.existsSync(direct)) return direct;
    }

    return null;
  }

  function collectModule(filePath: string): number {
    const resolved = path.resolve(filePath);
    if (moduleIds.has(resolved)) return moduleIds.get(resolved)!;

    const id = nextId++;
    moduleIds.set(resolved, id);

    let source: string;
    try {
      source = fs.readFileSync(resolved, "utf-8");
    } catch {
      source = "// Could not read: " + resolved;
    }

    // For JSON files, wrap as module.exports = <json>
    if (resolved.endsWith(".json")) {
      source = `module.exports = ${source};`;
    }

    modules.set(resolved, source);

    // Find ALL require('...') calls and recursively collect
    const requireRegex = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    let match;
    while ((match = requireRegex.exec(source)) !== null) {
      const dep = resolveRequire(resolved, match[1]);
      if (dep) collectModule(dep);
    }

    return id;
  }

  const entryId = collectModule(entryFile);

  console.log(`[tsclr]   Bundled ${modules.size} modules`);

  // Generate bundled output
  const lines: string[] = [];
  lines.push(`// Bundled npm package: ${path.basename(packageDir)} (${modules.size} modules)`);
  lines.push(`var __modules = {};`);
  lines.push(`var __cache = {};`);
  // Save global require before closures shadow it
  // Note: in CJS mode, 'require' at module scope is the global function
  lines.push(`var __globalRequire = require;`);
  lines.push(`function __require(id) {`);
  lines.push(`  if (__cache[id]) return __cache[id].exports;`);
  lines.push(`  var mod = { exports: {} };`);
  lines.push(`  __cache[id] = mod;`);
  lines.push(`  try { if (__modules[id]) __modules[id](mod, mod.exports, __require); }`);
  lines.push(`  catch (e) { if (typeof console !== 'undefined') console.error('[npm:' + id + '] ' + (e && e.message ? e.message : e)); }`);
  lines.push(`  return mod.exports;`);
  lines.push(`}`);
  lines.push(``);

  for (const [filePath, source] of modules) {
    const id = moduleIds.get(filePath)!;

    // Replace ALL require('...') calls with __require(id) where resolved
    let transformed = source;
    const requireRegex2 = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    transformed = transformed.replace(requireRegex2, (_match, spec) => {
      const dep = resolveRequire(filePath, spec as string);
      if (dep && moduleIds.has(dep)) {
        return `__require(${moduleIds.get(dep)})`;
      }
      // Node built-in or unresolved — delegate to the saved global require
      return `__globalRequire("${spec}")`;
    });

    lines.push(`__modules[${id}] = function(module, exports, require) {`);
    lines.push(transformed);
    lines.push(`};`);
    lines.push(``);
  }

  // Export the entry module result as a variable that will become a static field.
  // The module resolver reads this via $GetExport$ methods.
  lines.push(`var __bundleExport = __require(${entryId});`);

  return lines.join("\n");
}

// === CLI commands ===

const program = new Command();

program
  .name("tsclr")
  .description("Compile TypeScript to .NET CIL assemblies")
  .version("0.1.0");

program
  .command("build [targets...]")
  .description("Compile from package.json or source files")
  .option("-o, --output <dir>", "Output directory", "./.out")
  .option("-n, --name <name>", "Override assembly name")
  .option("-r, --release", "Build in Release configuration")
  .action((targets: string[], opts) => {
    const resolved = resolveTarget(targets);
    const assemblyName = opts.name ?? resolved.assemblyName;
    build(resolved.files, opts.output, assemblyName, false, !!opts.release, resolved.npmDeps, resolved.projectDir);
  });

program
  .command("run [targets...]")
  .description("Compile and run from package.json or source files")
  .option("-o, --output <dir>", "Output directory", "./.out")
  .option("-n, --name <name>", "Override assembly name")
  .option("-r, --release", "Build in Release configuration")
  .action((targets: string[], opts) => {
    const resolved = resolveTarget(targets);
    const assemblyName = opts.name ?? resolved.assemblyName;
    build(resolved.files, opts.output, assemblyName, true, !!opts.release, resolved.npmDeps, resolved.projectDir);
  });

function build(files: string[], outputDir: string, assemblyName: string, shouldRun: boolean, release: boolean = false, npmDeps?: NpmDependency[], projectDir?: string): void {
  const resolvedFiles = files.map(f => path.resolve(f));

  for (const f of resolvedFiles) {
    if (!fs.existsSync(f)) {
      console.error(`Error: File not found: ${f}`);
      process.exit(1);
    }
  }

  const outDir = path.resolve(outputDir);
  fs.mkdirSync(outDir, { recursive: true });

  const config = release ? "Release" : "Debug";
  const runtimeDll = path.resolve(__dirname, `../TsClr.Runtime/bin/${config}/net10.0/TsClr.Runtime.dll`);
  const nodeDll = path.resolve(__dirname, `../TsClr.Node/bin/${config}/net10.0/TsClr.Node.dll`);
  const packageShimsDll = path.resolve(__dirname, `../TsClr.Extensions.PackageShims/bin/${config}/net10.0/TsClr.Extensions.PackageShims.dll`);

  // Compile npm dependencies first (so we can map their assembly names for imports)
  const npmDllPaths: string[] = [];
  const npmAssemblyMap: Record<string, string> = {};
  if (npmDeps && npmDeps.length > 0) {
    for (const dep of npmDeps) {
      console.log(`[tsclr] Compiling npm dependency: ${dep.name}@${dep.version}`);
      try {
        const dllName = `npmref-${dep.name.replace(/[^a-zA-Z0-9._-]/g, "_")}-${dep.version}`;
        const depDir = path.join(outDir, "..", ".npm-build", dllName);
        fs.mkdirSync(depDir, { recursive: true });

        // Bundle the package (resolve internal requires into a single file)
        const bundledSource = bundleNpmPackage(dep.entryFile, dep.packageDir);
        const bundledPath = path.join(depDir, `${dllName}.js`);
        fs.writeFileSync(bundledPath, bundledSource, "utf-8");

        const depResult = compile({
          inputFiles: [bundledPath],
          assemblyName: dllName,
          outputDir: depDir,
        });

        // Write the npm dependency IL in its own directory
        const depIlPath = path.join(depDir, `${dllName}.il`);
        fs.writeFileSync(depIlPath, depResult.il, "utf-8");

        // Write ilproj for the dependency (in its own directory — avoids IL file conflicts)
        const depIlprojPath = path.join(depDir, `${dllName}.ilproj`);
        fs.writeFileSync(depIlprojPath, `<Project Sdk="Microsoft.NET.Sdk.IL">
  <PropertyGroup>
    <OutputType>Library</OutputType>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <Reference Include="TsClr.Runtime">
      <HintPath>${runtimeDll}</HintPath>
    </Reference>
    <Reference Include="TsClr.Node">
      <HintPath>${nodeDll}</HintPath>
    </Reference>
    <Reference Include="TsClr.Extensions.PackageShims">
      <HintPath>${packageShimsDll}</HintPath>
    </Reference>
  </ItemGroup>
</Project>
`, "utf-8");

        // Write global.json for the dependency
        fs.writeFileSync(path.join(depDir, "global.json"), JSON.stringify({
          "msbuild-sdks": { "Microsoft.NET.Sdk.IL": "10.0.0-rc.1.25451.107" }
        }, null, 2), "utf-8");

        // Build the dependency DLL
        try {
          execSync(`dotnet build "${depIlprojPath}" -c ${config} -v q`, {
            cwd: depDir, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"],
          });
          const dllPath = path.join(depDir, `bin/${config}/net10.0/${dllName}.dll`);
          if (fs.existsSync(dllPath)) {
            npmDllPaths.push(dllPath);
            npmAssemblyMap[dep.name] = `${dllName}.dll`;
            console.log(`[tsclr] Built npm: ${dep.name} → ${dllName}.dll`);
          }
        } catch (err: any) {
          console.warn(`[tsclr] Warning: Failed to build ${dep.name}: ${(err.stderr || err.message).split('\n').slice(0, 3).join('\n')}`);
        }
      } catch (err: any) {
        console.warn(`[tsclr] Warning: Failed to process ${dep.name}: ${err.message}`);
      }
    }
  }

  // Compile main project
  console.log(`[tsclr] Compiling ${resolvedFiles.length} file(s) → ${assemblyName}.dll`);

  const result = compile({
    inputFiles: resolvedFiles,
    assemblyName,
    outputDir: outDir,
    npmAssemblyMap: Object.keys(npmAssemblyMap).length > 0 ? npmAssemblyMap : undefined,
  });

  for (const d of result.diagnostics) {
    console.warn(`[tsclr] Warning: ${d}`);
  }

  // Clean old .il files in the main output directory
  for (const f of fs.readdirSync(outDir).filter(f => f.endsWith(".il"))) {
    fs.unlinkSync(path.join(outDir, f));
  }

  // Write outputs
  const ilPath = path.join(outDir, `${assemblyName}.il`);
  fs.writeFileSync(ilPath, result.il, "utf-8");

  if (result.importsJson) {
    fs.writeFileSync(path.join(outDir, "tsclr.imports.json"), result.importsJson, "utf-8");
  }

  // Build npm DLL reference items for the main ilproj
  const npmRefItems = npmDllPaths.map(dllPath => {
    const dllName = path.basename(dllPath, ".dll");
    return `    <Reference Include="${dllName}">
      <HintPath>${dllPath}</HintPath>
    </Reference>`;
  }).join("\n");

  const ilprojPath = path.join(outDir, `${assemblyName}.ilproj`);
  fs.writeFileSync(ilprojPath, `<Project Sdk="Microsoft.NET.Sdk.IL">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <Reference Include="TsClr.Runtime">
      <HintPath>${runtimeDll}</HintPath>
    </Reference>
    <Reference Include="TsClr.Node">
      <HintPath>${nodeDll}</HintPath>
    </Reference>
    <Reference Include="TsClr.Extensions.PackageShims">
      <HintPath>${packageShimsDll}</HintPath>
    </Reference>
${npmRefItems}
  </ItemGroup>
</Project>
`, "utf-8");

  const globalJsonPath = path.join(outDir, "global.json");
  if (!fs.existsSync(globalJsonPath)) {
    fs.writeFileSync(globalJsonPath, JSON.stringify({
      "msbuild-sdks": { "Microsoft.NET.Sdk.IL": "10.0.0-rc.1.25451.107" }
    }, null, 2), "utf-8");
  }

  // Build runtime, node modules, and package shims if needed
  if (!fs.existsSync(runtimeDll) || !fs.existsSync(nodeDll) || !fs.existsSync(packageShimsDll)) {
    console.log(`[tsclr] Building runtime (${config})...`);
    try {
      execSync(`dotnet build "${PACKAGE_SHIMS_PROJECT}" -c ${config}`, {
        encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (err: any) {
      console.error("[tsclr] Runtime build failed:");
      console.error(err.stderr || err.stdout || err.message);
      process.exit(1);
    }
  }

  // Build assembly
  console.log(`[tsclr] Building .NET assembly (${config})...`);
  try {
    execSync(`dotnet build "${ilprojPath}" -c ${config}`, {
      cwd: outDir, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (err: any) {
    console.error("[tsclr] Build failed:");
    console.error(err.stdout || "");
    console.error(err.stderr || "");
    process.exit(1);
  }

  const outputBinDir = path.join(outDir, `bin/${config}/net10.0`);
  const outputRuntimeDll = path.join(outputBinDir, "TsClr.Runtime.dll");
  if (!fs.existsSync(outputRuntimeDll)) {
    fs.copyFileSync(runtimeDll, outputRuntimeDll);
  }
  const outputNodeDll = path.join(outputBinDir, "TsClr.Node.dll");
  if (!fs.existsSync(outputNodeDll) && fs.existsSync(nodeDll)) {
    fs.copyFileSync(nodeDll, outputNodeDll);
  }
  const outputPackageShimsDll = path.join(outputBinDir, "TsClr.Extensions.PackageShims.dll");
  if (!fs.existsSync(outputPackageShimsDll) && fs.existsSync(packageShimsDll)) {
    fs.copyFileSync(packageShimsDll, outputPackageShimsDll);
  }

  // Copy compiled npm DLLs to the output bin directory
  for (const npmDll of npmDllPaths) {
    if (fs.existsSync(npmDll)) {
      const dest = path.join(outputBinDir, path.basename(npmDll));
      fs.copyFileSync(npmDll, dest);
    }
  }

  // Copy imports config
  const importsSrc = path.join(outDir, "tsclr.imports.json");
  if (fs.existsSync(importsSrc)) {
    fs.copyFileSync(importsSrc, path.join(outputBinDir, "tsclr.imports.json"));
  }

  console.log(`[tsclr] Build succeeded → ${path.join(outputBinDir, assemblyName + ".dll")}`);

  if (shouldRun) {
    const dllPath = path.join(outputBinDir, `${assemblyName}.dll`);
    console.log("---");
    try {
      const output = execSync(`dotnet exec "${dllPath}"`, {
        cwd: outDir, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"],
      });
      process.stdout.write(output);
    } catch (err: any) {
      if (err.stdout) process.stdout.write(err.stdout);
      if (err.stderr) process.stderr.write(err.stderr);
      process.exit(1);
    }
  }
}

program.parse();
