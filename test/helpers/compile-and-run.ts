/**
 * E2E test helper: compile TypeScript → IL → .NET assembly → run → capture output.
 */

import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { execSync, execFile, execFileSync } from "child_process";
import { compile } from "../../src/TsClr/compiler";

const RUNTIME_DLL = path.resolve(__dirname, "../../src/TsClr.Runtime/bin/Debug/net10.0/TsClr.Runtime.dll");
const NODE_DLL = path.resolve(__dirname, "../../src/TsClr.Node/bin/Debug/net10.0/TsClr.Node.dll");
const PACKAGE_SHIMS_DLL = path.resolve(__dirname, "../../src/TsClr.Extensions.PackageShims/bin/Debug/net10.0/TsClr.Extensions.PackageShims.dll");

let runtimeBuilt = false;

function ensureRuntime(): void {
  if (runtimeBuilt && fs.existsSync(RUNTIME_DLL) && fs.existsSync(NODE_DLL) && fs.existsSync(PACKAGE_SHIMS_DLL)) return;
  // Build TsClr.Extensions.PackageShims (which transitively builds TsClr.Node and TsClr.Runtime)
  const proj = path.resolve(__dirname, "../../src/TsClr.Extensions.PackageShims/TsClr.Extensions.PackageShims.csproj");
  execSync(`dotnet build "${proj}" -c Debug -v q`, {
    encoding: "utf-8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  runtimeBuilt = true;
}

const IL_SDK_VERSION = "10.0.0-rc.1.25451.107";
let ilasmPath: string | null | undefined;

/**
 * The ilasm of the IL SDK package, once an earlier build has restored it. Calling it directly skips what MSBuild
 * spends about a second on for each test: starting up, restoring and evaluating a project.
 */
function findIlasm(): string | null {
  if (ilasmPath !== undefined) return ilasmPath;
  const platform = ({ win32: "win", linux: "linux", darwin: "osx" } as Record<string, string>)[process.platform];
  const rid = `${platform}-${os.arch()}`;
  const packages = process.env.NUGET_PACKAGES ?? path.join(os.homedir(), ".nuget", "packages");
  const candidate = path.join(packages, `runtime.${rid}.microsoft.netcore.ilasm`, IL_SDK_VERSION, "runtimes", rid, "native", process.platform === "win32" ? "ilasm.exe" : "ilasm");
  ilasmPath = platform && fs.existsSync(candidate) ? candidate : null;
  return ilasmPath;
}

export async function compileAndRun(
  tsSource: string,
  fileName: string = "test.ts",
  /** Further modules of the same assembly, keyed by file name, initialised first */
  modules: Record<string, string> = {},
  options: Partial<Parameters<typeof compile>[0]> = {},
): Promise<string> {
  ensureRuntime();

  // TSCLR_TIMING=1 prints where the time of each test goes
  const laps: Record<string, number> = {};
  let last = performance.now();
  const lap = (name: string): void => {
    const now = performance.now();
    laps[name] = Math.round(now - last);
    last = now;
  };

  // Create temp directory
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsclr-test-"));

  try {
    // Write source
    const srcPath = path.join(tmpDir, fileName);
    fs.writeFileSync(srcPath, tsSource, "utf-8");

    const modulePaths = Object.entries(modules).map(([name, source]) => {
      const modulePath = path.join(tmpDir, name);
      fs.mkdirSync(path.dirname(modulePath), { recursive: true });
      fs.writeFileSync(modulePath, source, "utf-8");
      return modulePath;
    });

    // Compile
    const result = compile({
      inputFiles: [...modulePaths, srcPath],
      assemblyName: "TestApp",
      outputDir: tmpDir,
      ...options,
    });

    lap("compile");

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
    <Reference Include="TsClr.Node">
      <HintPath>${NODE_DLL}</HintPath>
    </Reference>
    <Reference Include="TsClr.Extensions.PackageShims">
      <HintPath>${PACKAGE_SHIMS_DLL}</HintPath>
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

    // Build: with ilasm itself when it is there, else through MSBuild, which also restores it for the next test
    const ilasm = process.env.TSCLR_MSBUILD ? null : findIlasm();
    try {
      if (ilasm) {
        const out = path.join(tmpDir, "bin/Debug/net10.0");
        fs.mkdirSync(out, { recursive: true });
        execFileSync(ilasm, ["-QUIET", "-NOLOGO", "-OPTIMIZE", "-EXE", `-OUTPUT=${path.join(out, "TestApp.dll")}`, ilPath], {
          cwd: tmpDir,
          encoding: "utf-8",
          stdio: ["pipe", "pipe", "pipe"],
        });
        fs.writeFileSync(path.join(out, "TestApp.runtimeconfig.json"), JSON.stringify({
          runtimeOptions: { tfm: "net10.0", framework: { name: "Microsoft.NETCore.App", version: "10.0.0" } },
        }), "utf-8");
      } else {
        execSync(`dotnet build "${ilprojPath}" -v q`, {
          cwd: tmpDir,
          encoding: "utf-8",
          stdio: ["pipe", "pipe", "pipe"],
        });
        ilasmPath = undefined;
      }
    } catch (err: any) {
      const ilContent = fs.readFileSync(ilPath, "utf-8");
      throw new Error(
        `Build failed:\n${err.stderr || err.stdout || err.message}\n\nGenerated IL:\n${ilContent}`
      );
    }

    lap("build");

    // Copy runtime + config to output
    const binDir = path.join(tmpDir, "bin/Debug/net10.0");
    const rtDest = path.join(binDir, "TsClr.Runtime.dll");
    if (!fs.existsSync(rtDest)) {
      fs.copyFileSync(RUNTIME_DLL, rtDest);
    }
    const nodeDest = path.join(binDir, "TsClr.Node.dll");
    if (!fs.existsSync(nodeDest) && fs.existsSync(NODE_DLL)) {
      fs.copyFileSync(NODE_DLL, nodeDest);
    }
    const packageShimsDest = path.join(binDir, "TsClr.Extensions.PackageShims.dll");
    if (!fs.existsSync(packageShimsDest) && fs.existsSync(PACKAGE_SHIMS_DLL)) {
      fs.copyFileSync(PACKAGE_SHIMS_DLL, packageShimsDest);
    }
    // Copy tsclr.imports.json next to the executable
    const importsJsonSrc = path.join(tmpDir, "tsclr.imports.json");
    if (fs.existsSync(importsJsonSrc)) {
      fs.copyFileSync(importsJsonSrc, path.join(binDir, "tsclr.imports.json"));
    }

    // Run (async to avoid blocking Node.js event loop — needed for fetch tests
    // that hit a local HTTP server in the same process)
    const dllPath = path.join(binDir, "TestApp.dll");
    const output = await new Promise<string>((resolve, reject) => {
      const proc = execFile("dotnet", ["exec", dllPath], {
        cwd: tmpDir,
        encoding: "utf-8",
        timeout: 30000,
      }, (err, stdout, stderr) => {
        if (err) reject(new Error(`Run failed:\n${stderr || stdout || err.message}`));
        else resolve(stdout);
      });
    });
    lap("run");
    if (process.env.TSCLR_TIMING) process.stderr.write(`[timing] ${JSON.stringify(laps)}
`);
    return output;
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
