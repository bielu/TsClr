import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lowerAsync } from "../../src/TsClr/compiler/lower-async";

describe("the cache of rewritten files (TSCLR_CACHE)", () => {
  const source = "export async function f() { await 1; }";
  const entries = () => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => path.join(e.parentPath, e.name));
  let folder: string;
  const before = process.env.TSCLR_CACHE;

  beforeEach(() => { process.env.TSCLR_CACHE = folder = fs.mkdtempSync(path.join(os.tmpdir(), "tsclr-cache-")); });
  afterEach(() => {
    if (before === undefined) delete process.env.TSCLR_CACHE; else process.env.TSCLR_CACHE = before;
    fs.rmSync(folder, { recursive: true });
  });

  it("gives the same result as without it, and reads an entry back", () => {
    const first = lowerAsync("/a.ts", source);
    expect(entries()).toHaveLength(1);
    delete process.env.TSCLR_CACHE;
    expect(lowerAsync("/a.ts", source)).toBe(first);

    process.env.TSCLR_CACHE = folder;
    fs.writeFileSync(entries()[0], "from the cache");
    expect(lowerAsync("/a.ts", source)).toBe("from the cache");
  });

  it("has an entry of its own for a changed file", () => {
    lowerAsync("/a.ts", source);
    expect(lowerAsync("/a.ts", source.replace("1", "2"))).toContain("2");
    expect(entries()).toHaveLength(2);
  });
});
