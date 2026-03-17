#!/usr/bin/env node
/**
 * TsClr CLI — compile TypeScript to .NET CIL executables.
 * Spec reference: 01-architecture.md §1
 */

import { Command } from "commander";
import * as fs from "fs";
import * as path from "path";
import { execSync } from "child_process";
import { compile } from "../compiler";

const RUNTIME_PROJECT = path.resolve(__dirname, "../../runtime/TsClr.Runtime.csproj");

const program = new Command();

program
  .name("tsclr")
  .description("Compile TypeScript to .NET CIL assemblies")
  .version("0.1.0");

program
  .command("build <files...>")
  .description("Compile TypeScript files to a .NET assembly")
  .option("-o, --output <dir>", "Output directory", "./tsclr-output")
  .option("-n, --name <name>", "Assembly name", "TsClrApp")
  .action((files: string[], opts) => {
    build(files, opts.output, opts.name, false);
  });

program
  .command("run <files...>")
  .description("Compile and run TypeScript files")
  .option("-o, --output <dir>", "Output directory", "./tsclr-output")
  .option("-n, --name <name>", "Assembly name", "TsClrApp")
  .action((files: string[], opts) => {
    build(files, opts.output, opts.name, true);
  });

function build(files: string[], outputDir: string, assemblyName: string, shouldRun: boolean): void {
  const resolvedFiles = files.map(f => path.resolve(f));

  for (const f of resolvedFiles) {
    if (!fs.existsSync(f)) {
      console.error(`Error: File not found: ${f}`);
      process.exit(1);
    }
  }

  console.log(`[tsclr] Compiling ${resolvedFiles.length} file(s)...`);

  const result = compile({
    inputFiles: resolvedFiles,
    assemblyName,
    outputDir: path.resolve(outputDir),
  });

  // Report diagnostics
  for (const d of result.diagnostics) {
    console.warn(`[tsclr] Warning: ${d}`);
  }

  // Ensure output directory
  const outDir = path.resolve(outputDir);
  fs.mkdirSync(outDir, { recursive: true });

  // Clean old .il files
  for (const f of fs.readdirSync(outDir).filter(f => f.endsWith(".il"))) {
    fs.unlinkSync(path.join(outDir, f));
  }

  // Write .il output
  const ilPath = path.join(outDir, `${assemblyName}.il`);
  fs.writeFileSync(ilPath, result.il, "utf-8");
  console.log(`[tsclr] Generated: ${ilPath}`);

  // Write .ilproj
  const ilprojPath = path.join(outDir, `${assemblyName}.ilproj`);
  const runtimeDll = path.resolve(__dirname, "../../runtime/bin/Debug/net10.0/TsClr.Runtime.dll");
  fs.writeFileSync(ilprojPath, `<Project Sdk="Microsoft.NET.Sdk.IL">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <Reference Include="TsClr.Runtime">
      <HintPath>${runtimeDll}</HintPath>
    </Reference>
  </ItemGroup>
</Project>
`, "utf-8");

  // Write global.json
  const globalJsonPath = path.join(outDir, "global.json");
  if (!fs.existsSync(globalJsonPath)) {
    fs.writeFileSync(globalJsonPath, JSON.stringify({
      "msbuild-sdks": {
        "Microsoft.NET.Sdk.IL": "10.0.0-rc.1.25451.107"
      }
    }, null, 2), "utf-8");
  }

  // Build the runtime first if needed
  if (!fs.existsSync(runtimeDll)) {
    console.log(`[tsclr] Building runtime...`);
    try {
      execSync(`dotnet build "${RUNTIME_PROJECT}" -c Debug`, {
        encoding: "utf-8",
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (err: any) {
      console.error("[tsclr] Runtime build failed:");
      console.error(err.stderr || err.stdout || err.message);
      process.exit(1);
    }
  }

  // Build the assembly
  console.log(`[tsclr] Building .NET assembly...`);
  try {
    execSync(`dotnet build "${ilprojPath}"`, {
      cwd: outDir,
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (err: any) {
    console.error("[tsclr] Build failed:");
    console.error(err.stdout || "");
    console.error(err.stderr || "");
    process.exit(1);
  }

  // Copy runtime dll to output
  const outputBinDir = path.join(outDir, "bin/Debug/net10.0");
  const outputRuntimeDll = path.join(outputBinDir, "TsClr.Runtime.dll");
  if (!fs.existsSync(outputRuntimeDll)) {
    fs.copyFileSync(runtimeDll, outputRuntimeDll);
  }

  console.log(`[tsclr] Build succeeded!`);

  if (shouldRun) {
    const dllPath = path.join(outputBinDir, `${assemblyName}.dll`);
    console.log(`[tsclr] Running...`);
    console.log("---");
    try {
      const output = execSync(`dotnet exec "${dllPath}"`, {
        cwd: outDir,
        encoding: "utf-8",
        stdio: ["pipe", "pipe", "pipe"],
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
