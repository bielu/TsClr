/**
 * E2E test helper: compile TypeScript → IL → .NET assembly → run → capture output.
 */

import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { execSync } from "child_process";
import { compile } from "../../src/TsClr/compiler";

const RUNTIME_DLL = path.resolve(__dirname, "../../src/TsClr.Runtime/bin/Debug/net10.0/TsClr.Runtime.dll");

let runtimeBuilt = false;

function ensureRuntime(): void {
  if (runtimeBuilt && fs.existsSync(RUNTIME_DLL)) return;
  const proj = path.resolve(__dirname, "../../src/TsClr.Runtime/TsClr.Runtime.csproj");
  execSync(`dotnet build "${proj}" -c Debug -v q`, {
    encoding: "utf-8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  runtimeBuilt = true;
}

export async function compileAndRun(tsSource: string, fileName: string = "test.ts"): Promise<string> {
  ensureRuntime();

  // Create temp directory
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsclr-test-"));

  try {
    // Write source
    const srcPath = path.join(tmpDir, fileName);
    fs.writeFileSync(srcPath, tsSource, "utf-8");

    // Compile
    const result = compile({
      inputFiles: [srcPath],
      assemblyName: "TestApp",
      outputDir: tmpDir,
    });

    // Write IL
    const ilPath = path.join(tmpDir, "TestApp.il");
    fs.writeFileSync(ilPath, result.il, "utf-8");

    // Write .ilproj
    const ilprojPath = path.join(tmpDir, "TestApp.ilproj");
    fs.writeFileSync(ilprojPath, `<Project Sdk="Microsoft.NET.Sdk.IL">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <Reference Include="TsClr.Runtime">
      <HintPath>${RUNTIME_DLL}</HintPath>
    </Reference>
  </ItemGroup>
</Project>
`, "utf-8");

    // Write global.json
    fs.writeFileSync(path.join(tmpDir, "global.json"), JSON.stringify({
      "msbuild-sdks": {
        "Microsoft.NET.Sdk.IL": "10.0.0-rc.1.25451.107"
      }
    }), "utf-8");

    // Write tsclr.imports.json
    if (result.importsJson) {
      fs.writeFileSync(path.join(tmpDir, "tsclr.imports.json"), result.importsJson, "utf-8");
    }

    // Build
    try {
      execSync(`dotnet build "${ilprojPath}" -v q`, {
        cwd: tmpDir,
        encoding: "utf-8",
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (err: any) {
      const ilContent = fs.readFileSync(ilPath, "utf-8");
      throw new Error(
        `Build failed:\n${err.stderr || err.stdout || err.message}\n\nGenerated IL:\n${ilContent}`
      );
    }

    // Copy runtime + config to output
    const binDir = path.join(tmpDir, "bin/Debug/net10.0");
    const rtDest = path.join(binDir, "TsClr.Runtime.dll");
    if (!fs.existsSync(rtDest)) {
      fs.copyFileSync(RUNTIME_DLL, rtDest);
    }
    // Copy tsclr.imports.json next to the executable
    const importsJsonSrc = path.join(tmpDir, "tsclr.imports.json");
    if (fs.existsSync(importsJsonSrc)) {
      fs.copyFileSync(importsJsonSrc, path.join(binDir, "tsclr.imports.json"));
    }

    // Run
    const dllPath = path.join(binDir, "TestApp.dll");
    try {
      const output = execSync(`dotnet exec "${dllPath}"`, {
        cwd: tmpDir,
        encoding: "utf-8",
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 10000,
      });
      return output;
    } catch (err: any) {
      throw new Error(
        `Run failed:\n${err.stderr || err.stdout || err.message}`
      );
    }
  } finally {
    // Cleanup
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Compile only (don't run) — returns the generated IL for snapshot testing.
 */
export function compileToIL(tsSource: string, fileName: string = "test.ts"): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsclr-il-"));
  try {
    const srcPath = path.join(tmpDir, fileName);
    fs.writeFileSync(srcPath, tsSource, "utf-8");

    const result = compile({
      inputFiles: [srcPath],
      assemblyName: "TestApp",
      outputDir: tmpDir,
    });
    return result.il;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
