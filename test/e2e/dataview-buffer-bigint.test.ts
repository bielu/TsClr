import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("DataView", () => {
  it("is made over a new ArrayBuffer, and exposes it and its extent", async () => {
    const out = await compileAndRun(`
      const buffer = new ArrayBuffer(16);
      const view = new DataView(buffer, 4);
      console.log(view.buffer === buffer, view.byteOffset, view.byteLength, new DataView(view.buffer, 8).byteLength);
    `);
    expect(out.trim()).toBe("true 4 12 8");
  }, 120000);

  it("reads and writes 64-bit values as BigInt", async () => {
    const out = await compileAndRun(`
      const view = new DataView(new ArrayBuffer(8));
      view.setBigUint64(0, 18446744073709551615n, true);
      console.log(String(view.getBigUint64(0, true)), String(view.getBigInt64(0, true)));
    `);
    expect(out.trim()).toBe("18446744073709551615 -1");
  }, 120000);
});
