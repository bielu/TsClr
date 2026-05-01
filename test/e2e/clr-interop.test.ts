import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("CLR Interop", () => {
  describe("System namespace", () => {
    it("DateTime.Now returns a date string", async () => {
      const output = await compileAndRun(`
        import { DateTime } from 'clr:System';
        const now = DateTime.Now;
        console.log(typeof now.ToString());
      `);
      expect(output.trim()).toBe("string");
    });

    it("DateTime.UtcNow works", async () => {
      const output = await compileAndRun(`
        import { DateTime } from 'clr:System';
        console.log(DateTime.UtcNow.Year >= 2026);
      `);
      expect(output.trim()).toBe("true");
    });

    it("Guid.NewGuid generates unique IDs", async () => {
      const output = await compileAndRun(`
        import { Guid } from 'clr:System';
        const a = Guid.NewGuid().ToString();
        const b = Guid.NewGuid().ToString();
        console.log(a !== b);
        console.log(a.length === 36);
      `);
      expect(output.trim()).toBe("true\ntrue");
    });

    it("Environment properties are accessible", async () => {
      const output = await compileAndRun(`
        import { Environment } from 'clr:System';
        console.log(typeof Environment.MachineName);
        console.log(Environment.ProcessorCount > 0);
        console.log(typeof Environment.Is64BitProcess);
      `);
      expect(output.trim()).toBe("string\ntrue\nboolean");
    });

    it("Convert.ToString with radix", async () => {
      const output = await compileAndRun(`
        import { Convert } from 'clr:System';
        console.log(Convert.ToString(255, 16));
        console.log(Convert.ToString(8, 2));
        console.log(Convert.ToInt32("42"));
      `);
      expect(output.trim()).toBe("ff\n1000\n42");
    });

    it("Math static members", async () => {
      const output = await compileAndRun(`
        import { Math as MathClr } from 'clr:System';
        console.log(MathClr.PI > 3.14);
        console.log(MathClr.Sqrt(144));
        console.log(MathClr.Pow(2, 10));
        console.log(MathClr.Abs(-42));
      `);
      expect(output.trim()).toBe("true\n12\n1024\n42");
    });
  });

  describe("System.IO namespace", () => {
    it("File.WriteAllText and ReadAllText", async () => {
      const output = await compileAndRun(`
        import { File, Path } from 'clr:System.IO';
        const tmp = Path.Combine(Path.GetTempPath(), "tsclr-test-" + Date.now() + ".txt");
        File.WriteAllText(tmp, "hello from TsClr");
        const content = File.ReadAllText(tmp);
        console.log(content);
        File.Delete(tmp);
      `);
      expect(output.trim()).toBe("hello from TsClr");
    });

    it("Path operations", async () => {
      const output = await compileAndRun(`
        import { Path } from 'clr:System.IO';
        console.log(Path.GetExtension("file.txt"));
        console.log(Path.GetFileNameWithoutExtension("dir/file.txt"));
        console.log(Path.GetFileName("/usr/bin/dotnet"));
      `);
      expect(output.trim()).toBe(".txt\nfile\ndotnet");
    });

    it("Directory operations", async () => {
      const output = await compileAndRun(`
        import { Directory, Path } from 'clr:System.IO';
        const tmp = Path.GetTempPath();
        console.log(Directory.Exists(tmp));
        console.log(typeof Directory.GetCurrentDirectory());
      `);
      expect(output.trim()).toBe("true\nstring");
    });
  });

  describe("constructors (new)", () => {
    it("can construct .NET objects", async () => {
      const output = await compileAndRun(`
        import { DateTime } from 'clr:System';
        const d = new DateTime(2026, 1, 15);
        console.log(d.Year);
        console.log(d.Month);
        console.log(d.Day);
      `);
      expect(output.trim()).toBe("2026\n1\n15");
    });
  });

  describe("type import (Namespace/Type)", () => {
    it("import single type with slash syntax", async () => {
      const output = await compileAndRun(`
        import Guid from 'clr:System/Guid';
        const id = Guid.NewGuid().ToString();
        console.log(id.length === 36);
      `);
      expect(output.trim()).toBe("true");
    });
  });

  describe("namespace wildcard", () => {
    it("import * as Namespace", async () => {
      const output = await compileAndRun(`
        import * as IO from 'clr:System.IO';
        console.log(typeof IO.Path);
        console.log(typeof IO.File);
        console.log(IO.Path.GetExtension("test.js"));
      `);
      expect(output.trim()).toBe("function\nfunction\n.js");
    });
  });

  describe("return value marshalling", () => {
    it("string returns become JS strings", async () => {
      const output = await compileAndRun(`
        import { Guid } from 'clr:System';
        const s = Guid.NewGuid().ToString();
        console.log(typeof s);
        console.log(s.includes("-"));
      `);
      expect(output.trim()).toBe("string\ntrue");
    });

    it("number returns become JS numbers", async () => {
      const output = await compileAndRun(`
        import { Math as M } from 'clr:System';
        const n = M.Sqrt(16);
        console.log(typeof n);
        console.log(n + 1);
      `);
      expect(output.trim()).toBe("number\n5");
    });

    it("boolean returns become JS booleans", async () => {
      const output = await compileAndRun(`
        import { File } from 'clr:System.IO';
        const exists = File.Exists("/nonexistent/path");
        console.log(typeof exists);
        console.log(exists);
      `);
      expect(output.trim()).toBe("boolean\nfalse");
    });

    it("array returns become JS arrays", async () => {
      const output = await compileAndRun(`
        import { Directory, Path } from 'clr:System.IO';
        const tmp = Path.GetTempPath();
        const files = Directory.GetFiles(tmp);
        console.log(Array.isArray(files));
        console.log(typeof files.length);
      `);
      expect(output.trim()).toBe("true\nnumber");
    });
  });
});
