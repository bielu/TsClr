import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("an expression nested deeper than sixteen values", () => {
  it("runs, in a function and at module level", async () => {
    const out = await compileAndRun(`
      const add = (a: any, b: any) => a + b;
      function deep(x: any) { return add(29, add(28, add(27, add(26, add(25, add(24, add(23, add(22, add(21, add(20, add(19, add(18, add(17, add(16, add(15, add(14, add(13, add(12, add(11, add(10, add(9, add(8, add(7, add(6, add(5, add(4, add(3, add(2, add(1, add(0, x)))))))))))))))))))))))))))))); }
      const x = 1;
      console.log(deep(x), add(29, add(28, add(27, add(26, add(25, add(24, add(23, add(22, add(21, add(20, add(19, add(18, add(17, add(16, add(15, add(14, add(13, add(12, add(11, add(10, add(9, add(8, add(7, add(6, add(5, add(4, add(3, add(2, add(1, add(0, x)))))))))))))))))))))))))))))));
    `);
    expect(out.trim()).toBe("436 436");
  }, 120000);
});
