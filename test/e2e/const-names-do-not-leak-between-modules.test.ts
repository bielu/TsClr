import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The names of the const declarations of one module stayed in the emitter and reached the next: a class field initializer
// that assigns to a module-level `let n` threw "Assignment to constant variable 'n'" when an earlier module had a `const n`.
const other = `
export const n = 5;
export const label = "other " + n;
`;
const main = `
import { label } from "./other.js";
let n = 0;
let total = 0;
class Counter { id = n++; bump = (total += 10); }
function run() {
  const a = new Counter();
  const b = new Counter();
  console.log([label, a.id, b.id, n, total].join("|"));
}
run();`;
const expected = "other 5|0|1|2|20";

describe("const names do not leak between modules", () => {
  it("native", async () => {
    expect((await compileAndRun(main, "main.ts", { "other.ts": other })).trim()).toBe(expected);
  }, 120000);
  it("product path", async () => {
    expect((await compileAndRun(main, "main.ts", { "other.ts": other }, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
