import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("module loading that is not supported", () => {
  it("rejects a dynamic import and gives import.meta a placeholder url", async () => {
    const output = await compileAndRun(`
      const name = "./other";
      import(name).catch((e: any) => console.log(e.message));
      console.log(import.meta.url);
    `);
    expect(output.trim().split("\n").map(l => l.trim())).toEqual([
      "file:///tsclr-compiled-module",
      "Dynamic import is not supported by compiled code: ./other",
    ]);
  }, 120000);
});
