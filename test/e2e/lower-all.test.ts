import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lowerAsync } from "../../src/TsClr/compiler/lower-async";

describe("rewriting many files, with worker threads", () => {
  const root = path.resolve(__dirname, "../..");
  let folder: string;
  beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), "tsclr-all-")); });
  afterEach(() => { fs.rmSync(folder, { recursive: true }); });

  /** In a process of its own, started like the compiler: there the workers can load TypeScript files */
  function lowerAll(files: [string, string][]): { texts: [string, string][]; byWorkers: number } {
    const script = path.join(folder, "run.cjs");
    fs.writeFileSync(script, `
      const lowering = require(${JSON.stringify(path.join(root, "src/TsClr/compiler/lower-async.ts"))});
      const { lowerAll } = require(${JSON.stringify(path.join(root, "src/TsClr/compiler/lower-all.ts"))});
      const texts = new Map(${JSON.stringify(files)});
      const original = lowering.rewrite;
      let here = 0;
      lowering.rewrite = file => { here++; return original(file); };
      lowerAll(texts);
      console.log(JSON.stringify({ texts: [...texts], byWorkers: texts.size - here }));`);
    const env = { ...process.env, TSCLR_CACHE: "" };
    return JSON.parse(execFileSync(process.execPath, ["-r", "./src/TsClr/register.cjs", script], { cwd: root, encoding: "utf8", env, stdio: "pipe" }));
  }
  // Large enough that the main thread cannot finish them before a worker has started
  const body = Array.from({ length: 60 }, (_, i) => `  for (const x of a) { if (x > ${i}) await b(() => x); }`).join("\n");
  const files = Array.from({ length: 80 }, (_, i): [string, string] => [`/f${i}.js`, `export async function f${i}(a, b) {\n${body}\n}`]);

  it("gives what each file gives alone, in the same order", () => {
    const { texts, byWorkers } = lowerAll(files);
    expect(texts).toEqual(files.map(([name, text]) => [name, lowerAsync(name, text)]));
    if (os.availableParallelism() > 1) expect(byWorkers).toBeGreaterThan(0);
  });

  it("names the file that Babel cannot read", () => {
    expect(() => lowerAll([...files, ["/broken.js", "async function f() { await 1; } let a; let a;"]])).toThrow(/\/broken\.js: async lowering failed/);
  });
});
