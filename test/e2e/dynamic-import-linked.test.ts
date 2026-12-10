import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const lazy = `
console.log("lazy runs");
export const answer = 42;
export function twice(n: number) { return n * 2; }
export default "the default";
`;
const main = `
async function run() {
  console.log("before");
  const m = await import("./lazy.js");
  console.log("after", m.answer, m.twice(4), m.default);
  const again = await import("./lazy.js");
  console.log(again.answer);
  try { await import("./missing-module.js"); console.log("no error"); } catch (e: any) { console.log("rejected:" + (e.message.indexOf("Dynamic import is not supported") === 0)); }
}
run().then(() => console.log("done"));
`;
const expected = ["lazy runs", "before", "after 42 8 the default", "42", "rejected:true", "done"].join("|");

describe("import() of a module that is part of the compilation", () => {
  it("returns its namespace in a promise, running the module once", async () => {
    const out = await compileAndRun(main, "main.ts", { "lazy.ts": lazy }, { lowerAsync: true });
    expect(out.trim().split(/\r?\n/).join("|")).toBe(expected);
  }, 120000);
});
