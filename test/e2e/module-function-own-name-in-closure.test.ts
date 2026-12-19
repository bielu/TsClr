import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The name counted as a local of the function itself, so the closure captured a slot that nobody filled and read undefined.
const source = `
function mk(n: any) { const m = function () { return ++(mk as any).order; }; return m; }
(mk as any).order = 0;
console.log(mk(1)(), mk(2)());
`;
const expected = `
1 2
`.trim();

describe("a nested closure that uses the name of the module function around it", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`reads the function${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
