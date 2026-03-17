#!/usr/bin/env node
/**
 * TsClr CLI - Compile TypeScript/JavaScript to .NET CIL executables
 *
 * Usage: npx ts-node src/cli.ts <input.ts> [--output <dir>] [--run]
 */

import * as fs from "fs";
import * as path from "path";
import { execSync } from "child_process";
import { TsClrCompiler } from "./compiler";

function main(): void {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    console.error("Usage: tsclr <input.ts|input.js> [--output <dir>] [--run]");
    console.error("");
    console.error("Options:");
    console.error(
      "  --output <dir>  Output directory (default: ./output)"
    );
    console.error("  --run           Build and run the output immediately");
    process.exit(1);
  }

  const inputFile = args[0];
  const outputDir =
    args.indexOf("--output") >= 0
      ? args[args.indexOf("--output") + 1]
      : path.join(__dirname, "..", "output");
  const shouldRun = args.includes("--run");

  if (!fs.existsSync(inputFile)) {
    console.error(`Error: Input file not found: ${inputFile}`);
    process.exit(1);
  }

  const source = fs.readFileSync(inputFile, "utf-8");
  const baseName = path.basename(inputFile, path.extname(inputFile));
  const assemblyName = "TsClrOutput";

  console.log(`[TsClr] Compiling ${inputFile}...`);

  // Compile TS/JS to IL
  const compiler = new TsClrCompiler(assemblyName);
  let ilCode: string;
  try {
    ilCode = compiler.compile(source, inputFile);
  } catch (err: any) {
    console.error(`[TsClr] Compilation error: ${err.message}`);
    process.exit(1);
  }

  // Clean previous .il files from output directory
  const existingIlFiles = fs.readdirSync(outputDir).filter(f => f.endsWith(".il"));
  for (const f of existingIlFiles) {
    fs.unlinkSync(path.join(outputDir, f));
  }

  // Write IL output
  const ilOutputPath = path.join(outputDir, `${baseName}.il`);
  fs.writeFileSync(ilOutputPath, ilCode, "utf-8");
  console.log(`[TsClr] Generated IL: ${ilOutputPath}`);

  // Ensure .ilproj and global.json exist
  const ilprojPath = path.join(outputDir, `${assemblyName}.ilproj`);
  const globalJsonPath = path.join(outputDir, "global.json");

  if (!fs.existsSync(ilprojPath)) {
    console.error(`[TsClr] Error: ${ilprojPath} not found`);
    process.exit(1);
  }
  if (!fs.existsSync(globalJsonPath)) {
    console.error(`[TsClr] Error: ${globalJsonPath} not found`);
    process.exit(1);
  }

  // Build with dotnet
  console.log(`[TsClr] Building .NET assembly...`);
  try {
    const buildOutput = execSync(`dotnet build ${ilprojPath}`, {
      cwd: outputDir,
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    console.log(buildOutput);
  } catch (err: any) {
    console.error(`[TsClr] Build failed:`);
    console.error(err.stdout || "");
    console.error(err.stderr || "");
    process.exit(1);
  }

  console.log(`[TsClr] Build succeeded!`);

  if (shouldRun) {
    console.log(`[TsClr] Running...`);
    console.log("---");
    try {
      const runOutput = execSync(`dotnet run --project ${ilprojPath}`, {
        cwd: outputDir,
        encoding: "utf-8",
        stdio: ["pipe", "pipe", "pipe"],
      });
      process.stdout.write(runOutput);
    } catch (err: any) {
      console.error(`[TsClr] Run failed:`);
      console.error(err.stdout || "");
      console.error(err.stderr || "");
      process.exit(1);
    }
  }
}

main();
