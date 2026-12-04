import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/TsClr/compiler";

describe("files whose module names collide", () => {
  it("declares each module class once", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tsclr-names-"));
    try {
      // `lib` is dropped from module names, so both would be called value
      const files = ["value.ts", "lib/value.ts"].map(name => {
        const file = path.join(dir, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `export function f() { return 1; }`);
        return file;
      });
      const il = compile({ inputFiles: files, assemblyName: "App", outputDir: dir }).il;
      const classes = [...il.matchAll(/^\.class public abstract sealed auto ansi (\S+)/gm)].map(m => m[1]);
      expect(classes.length).toBeGreaterThan(1);
      expect(new Set(classes).size).toEqual(classes.length);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
