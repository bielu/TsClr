import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("names that are CIL keywords", () => {
  it("can be used for module variables and functions", async () => {
    const output = await compileAndRun(`
      const any = 1, variant = 2, decimal = 3, struct = 4, vector = 5, currency = 6;
      function bstr() { return any + variant + decimal + struct + vector + currency; }
      console.log(bstr());
    `);
    expect(output.trim()).toEqual("21");
  }, 120000);
});
