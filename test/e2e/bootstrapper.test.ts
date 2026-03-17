import { describe, it, expect } from "vitest";
import { compileAndRun, compileToIL } from "../helpers/compile-and-run";
import { compile } from "../../src/TsClr/compiler";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";

describe("Bootstrapper", () => {
  it("program runs through Bootstrapper.Run", async () => {
    const output = await compileAndRun(`console.log("bootstrapped!");`);
    expect(output.trim()).toBe("bootstrapped!");
  });

  it("generated IL uses Bootstrapper, not direct Realm.CreateDefault", () => {
    const il = compileToIL(`console.log("hello");`);
    expect(il).toContain("Bootstrapper");
    expect(il).toContain("$InitializeAll");
    // Should NOT directly call Realm::CreateDefault from the entry point Main
    const mainSection = il.substring(il.indexOf("Main("), il.indexOf("$InitializeAll"));
    expect(mainSection).not.toContain("Realm::CreateDefault");
  });

  it("generated IL has $InitializeAll that calls module inits", () => {
    const il = compileToIL(`console.log("hello");`);
    expect(il).toContain("$InitializeAll");
    expect(il).toContain("$Initialize");
  });
});

describe("Import Map (tsclr.imports.json)", () => {
  it("compiler generates imports config", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsclr-cfg-"));
    try {
      const srcPath = path.join(tmpDir, "index.ts");
      fs.writeFileSync(srcPath, `
        import { add } from "./utils";
        console.log(add(1, 2));
      `);
      const utilsPath = path.join(tmpDir, "utils.ts");
      fs.writeFileSync(utilsPath, `
        export function add(a, b) { return a + b; }
      `);

      const result = compile({
        inputFiles: [utilsPath, srcPath],
        assemblyName: "TestApp",
        outputDir: tmpDir,
      });

      const config = JSON.parse(result.importsJson);
      expect(config.assembly).toBe("TestApp");
      expect(config.entryModule).toContain("index");
      expect(config.modules).toHaveLength(2);
      expect(config.imports["./utils"]).toContain("internal:");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("npm package imports get clr: prefix in import map", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsclr-npm-"));
    try {
      const srcPath = path.join(tmpDir, "index.ts");
      fs.writeFileSync(srcPath, `
        import _ from "lodash";
        import express from "express";
        console.log("hello");
      `);

      const result = compile({
        inputFiles: [srcPath],
        assemblyName: "TestApp",
        outputDir: tmpDir,
      });

      const config = JSON.parse(result.importsJson);
      expect(config.imports["lodash"]).toBe("clr:lodash.dll");
      expect(config.imports["express"]).toBe("clr:express.dll");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("node builtins get native: prefix in import map", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsclr-node-"));
    try {
      const srcPath = path.join(tmpDir, "index.ts");
      fs.writeFileSync(srcPath, `
        import fs from "fs";
        import path from "node:path";
        console.log("hello");
      `);

      const result = compile({
        inputFiles: [srcPath],
        assemblyName: "TestApp",
        outputDir: tmpDir,
      });

      const config = JSON.parse(result.importsJson);
      expect(config.imports["fs"]).toBe("native:fs");
      expect(config.imports["node:path"]).toBe("native:node:path");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("Multi-file with bootstrapper", () => {
  it("modules still work through bootstrapper", async () => {
    // Use the multi-file helper from modules.test.ts pattern
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tsclr-boot-"));
    const { execSync } = await import("child_process");
    const RUNTIME_DLL = path.resolve(__dirname, "../../src/TsClr.Runtime/bin/Debug/net10.0/TsClr.Runtime.dll");

    try {
      fs.writeFileSync(path.join(tmpDir, "utils.ts"), `
        export function greet(name) { return "Hello, " + name + "!"; }
      `);
      fs.writeFileSync(path.join(tmpDir, "index.ts"), `
        import { greet } from "./utils";
        console.log(greet("Bootstrapper"));
      `);

      const result = compile({
        inputFiles: [
          path.join(tmpDir, "utils.ts"),
          path.join(tmpDir, "index.ts"),
        ],
        assemblyName: "TestApp",
        outputDir: tmpDir,
      });

      fs.writeFileSync(path.join(tmpDir, "TestApp.il"), result.il);
      fs.writeFileSync(path.join(tmpDir, "tsclr.imports.json"), result.importsJson);
      fs.writeFileSync(path.join(tmpDir, "TestApp.ilproj"), `<Project Sdk="Microsoft.NET.Sdk.IL">
  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework></PropertyGroup>
  <ItemGroup><Reference Include="TsClr.Runtime"><HintPath>${RUNTIME_DLL}</HintPath></Reference></ItemGroup>
</Project>`);
      fs.writeFileSync(path.join(tmpDir, "global.json"), JSON.stringify({
        "msbuild-sdks": { "Microsoft.NET.Sdk.IL": "10.0.0-rc.1.25451.107" }
      }));

      execSync(`dotnet build TestApp.ilproj -v q`, { cwd: tmpDir, stdio: ["pipe", "pipe", "pipe"] });

      const binDir = path.join(tmpDir, "bin/Debug/net10.0");
      if (!fs.existsSync(path.join(binDir, "TsClr.Runtime.dll")))
        fs.copyFileSync(RUNTIME_DLL, path.join(binDir, "TsClr.Runtime.dll"));
      fs.copyFileSync(path.join(tmpDir, "tsclr.imports.json"), path.join(binDir, "tsclr.imports.json"));

      const output = execSync(`dotnet exec "${path.join(binDir, "TestApp.dll")}"`, {
        cwd: tmpDir, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"],
      });
      expect(output.trim()).toBe("Hello, Bootstrapper!");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
