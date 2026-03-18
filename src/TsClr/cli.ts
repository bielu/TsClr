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

interface ResolvedTarget {
  files: string[];
  assemblyName: string;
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

  return { files: [entryFile], assemblyName };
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
    build(resolved.files, opts.output, assemblyName, false, !!opts.release);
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
    build(resolved.files, opts.output, assemblyName, true, !!opts.release);
  });

function build(files: string[], outputDir: string, assemblyName: string, shouldRun: boolean, release: boolean = false): void {
  const resolvedFiles = files.map(f => path.resolve(f));

  for (const f of resolvedFiles) {
    if (!fs.existsSync(f)) {
      console.error(`Error: File not found: ${f}`);
      process.exit(1);
    }
  }

  console.log(`[tsclr] Compiling ${resolvedFiles.length} file(s) → ${assemblyName}.dll`);

  const result = compile({
    inputFiles: resolvedFiles,
    assemblyName,
    outputDir: path.resolve(outputDir),
  });

  for (const d of result.diagnostics) {
    console.warn(`[tsclr] Warning: ${d}`);
  }

  const outDir = path.resolve(outputDir);
  fs.mkdirSync(outDir, { recursive: true });

  // Clean old .il files
  for (const f of fs.readdirSync(outDir).filter(f => f.endsWith(".il"))) {
    fs.unlinkSync(path.join(outDir, f));
  }

  // Write outputs
  const ilPath = path.join(outDir, `${assemblyName}.il`);
  fs.writeFileSync(ilPath, result.il, "utf-8");

  if (result.importsJson) {
    fs.writeFileSync(path.join(outDir, "tsclr.imports.json"), result.importsJson, "utf-8");
  }

  const ilprojPath = path.join(outDir, `${assemblyName}.ilproj`);
  const config = release ? "Release" : "Debug";
  const runtimeDll = path.resolve(__dirname, `../TsClr.Runtime/bin/${config}/net10.0/TsClr.Runtime.dll`);
  const nodeDll = path.resolve(__dirname, `../TsClr.Node/bin/${config}/net10.0/TsClr.Node.dll`);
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
  </ItemGroup>
</Project>
`, "utf-8");

  const globalJsonPath = path.join(outDir, "global.json");
  if (!fs.existsSync(globalJsonPath)) {
    fs.writeFileSync(globalJsonPath, JSON.stringify({
      "msbuild-sdks": { "Microsoft.NET.Sdk.IL": "10.0.0-rc.1.25451.107" }
    }, null, 2), "utf-8");
  }

  // Build runtime and node modules if needed
  if (!fs.existsSync(runtimeDll) || !fs.existsSync(nodeDll)) {
    console.log(`[tsclr] Building runtime (${config})...`);
    try {
      execSync(`dotnet build "${NODE_PROJECT}" -c ${config}`, {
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
