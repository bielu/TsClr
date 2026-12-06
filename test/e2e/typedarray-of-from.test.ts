import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("TypedArray.of and TypedArray.from", () => {
  it("builds a Uint8Array from its arguments", async () => {
    const output = await compileAndRun(`
      const bytes = Uint8Array.of(1, 2, 300);
      console.log(bytes.length, bytes[0], bytes[1], bytes[2]);
    `);
    expect(output.trim()).toEqual("3 1 2 44");
  }, 120000);

  it("builds a typed array from an array, and maps while doing so", async () => {
    const output = await compileAndRun(`
      const doubled = Int32Array.from([1, 2, 3], (n: number) => n * 2);
      console.log(doubled.length, doubled[0], doubled[2]);
    `);
    expect(output.trim()).toEqual("3 2 6");
  }, 120000);
});
