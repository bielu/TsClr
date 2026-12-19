import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// It was compiled as the first parameter, which shifted all the others.
const source = `
function t(this: any, a: number, { b }: any, ...r: number[]) { return [this.q, a, b, r.length, arguments.length].join(); }
console.log(t.call({ q: 1 }, 2, { b: 3 }, 4, 5), t.length);
`;
const expected = `
1,2,3,2,4 2
`.trim();

describe("a declared this parameter", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`is a type annotation and takes no argument${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
