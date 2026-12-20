import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// IL has words that JavaScript uses freely as names
const source = `
const rethrow = 1, box = 2, async = 3; function ldnull(stloc: number) { return stloc + rethrow + box + async; }
console.log(ldnull(4));
`;
const expected = `
10
`.trim();

describe("names that are instructions in IL", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`are quoted${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
