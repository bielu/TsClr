import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("an ES module that mentions module.exports", () => {
  it("keeps one default export", async () => {
    const output = await compileAndRun(`
      function wrap(module: any) { module.exports = "wrapped"; return module.exports; }
      const value = wrap({ exports: {} });
      console.log(value);
      export { value, value as default };
    `);
    expect(output.trim()).toEqual("wrapped");
  }, 120000);
});
