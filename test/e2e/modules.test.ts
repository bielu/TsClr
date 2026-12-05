import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { execSync } from "child_process";
import { compile } from "../../src/TsClr/compiler";

const RUNTIME_DLL = path.resolve(__dirname, "../../src/TsClr.Runtime/bin/Debug/net10.0/TsClr.Runtime.dll");

async function compileAndRunMultiFile(
  files: Record<string, string>,
  entryFile: string
): Promise<string> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsclr-mod-"));

  try {
    // Write all source files
    const filePaths: string[] = [];
    for (const [name, content] of Object.entries(files)) {
      const filePath = path.join(tmpDir, name);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, content, "utf-8");
      filePaths.push(filePath);
    }

    // Compile all files together (entry file last for correct init order)
    const entryPath = path.join(tmpDir, entryFile);
    const orderedFiles = filePaths.filter(f => f !== entryPath);
    orderedFiles.push(entryPath);

    const result = compile({
      inputFiles: orderedFiles,
      assemblyName: "TestApp",
      outputDir: tmpDir,
    });

    const ilPath = path.join(tmpDir, "TestApp.il");
    fs.writeFileSync(ilPath, result.il, "utf-8");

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
</Project>`, "utf-8");

    fs.writeFileSync(path.join(tmpDir, "global.json"), JSON.stringify({
      "msbuild-sdks": { "Microsoft.NET.Sdk.IL": "10.0.0-rc.1.25451.107" }
    }), "utf-8");

    execSync(`dotnet build "${ilprojPath}" -v q`, {
      cwd: tmpDir, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"],
    });

    const binDir = path.join(tmpDir, "bin/Debug/net10.0");
    if (!fs.existsSync(path.join(binDir, "TsClr.Runtime.dll")))
      fs.copyFileSync(RUNTIME_DLL, path.join(binDir, "TsClr.Runtime.dll"));

    return execSync(`dotnet exec "${path.join(binDir, "TestApp.dll")}"`, {
      cwd: tmpDir, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"],
      timeout: 10000,
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

describe("Multi-file modules", () => {
  it("import named export from another file", async () => {
    const output = await compileAndRunMultiFile({
      "utils.ts": `
        export function add(a, b) { return a + b; }
        export const PI = 3.14;
      `,
      "index.ts": `
        import { add, PI } from "./utils";
        console.log(add(1, 2));
        console.log(PI);
      `,
    }, "index.ts");
    expect(output.trim()).toBe("3\n3.14");
  });

  it("export default without a name", async () => {
    const output = await compileAndRunMultiFile({
      "make.ts": `export default function (n) { return n * 2; }`,
      "box.ts": `export default class { value = 7; }`,
      "index.ts": `
        import make from "./make";
        import Box from "./box";
        console.log(make(2), new Box().value);
      `,
    }, "index.ts");
    expect(output.trim()).toBe("4 7");
  });

  it("exports a variable that a parameter further in shadows", async () => {
    // The shape compilers give a TypeScript namespace or enum
    const output = await compileAndRunMultiFile({
      "util.ts": `export var util; (function (util) { util.a = () => 1; util.b = () => util.a(); })(util || (util = {}));`,
      "index.ts": `
        import { util } from "./util";
        console.log(util.b());
      `,
    }, "index.ts");
    expect(output.trim()).toBe("1");
  });

  it("exports a variable that a local further in shadows", async () => {
    const output = await compileAndRunMultiFile({
      "parse.ts": `
        export const make = (n) => () => n;
        export const parse = make(1);
        export const wrap = (x) => { if (x) { const parse = make(2); return () => parse(); } };
      `,
      "index.ts": `
        import { parse, wrap } from "./parse";
        console.log(parse(), wrap(true)());
      `,
    }, "index.ts");
    expect(output.trim()).toBe("1 2");
  });

  it("import default export", async () => {
    const output = await compileAndRunMultiFile({
      "greeter.ts": `
        export default function greet(name) {
          return "Hello, " + name + "!";
        }
      `,
      "index.ts": `
        import greet from "./greeter";
        console.log(greet("World"));
      `,
    }, "index.ts");
    expect(output.trim()).toBe("Hello, World!");
  });

  it("multiple modules with dependencies", async () => {
    const output = await compileAndRunMultiFile({
      "math.ts": `
        export function square(x) { return x * x; }
        export function cube(x) { return x * x * x; }
      `,
      "formatter.ts": `
        import { square, cube } from "./math";
        export function formatPowers(n) {
          return n + "^2=" + square(n) + ", " + n + "^3=" + cube(n);
        }
      `,
      "index.ts": `
        import { formatPowers } from "./formatter";
        console.log(formatPowers(3));
      `,
    }, "index.ts");
    expect(output.trim()).toBe("3^2=9, 3^3=27");
  });
});
