import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// A .js input is compiled without strict. TypeScript then reads number | null as number, and the emitter treated the value as
// a double: null came back as 0 and undefined as NaN (zod's number().nullable().transform((v) => v)).
const source = `
/** @param {number | null} v */
const keep = (v) => v;
/** @param {number | undefined} v */
const keepOpt = (v) => v;
/** @param {number | null | undefined} v */
const orUndef = (v) => v ?? void 0;
function run() {
  const out = [typeof keep(null), String(keep(null)), typeof keepOpt(undefined), String(keepOpt(undefined)),
    typeof orUndef(null), String(orUndef(null)), String(keep(3)), String(orUndef(0))];
  console.log(out.join("|"));
}
run();`;
const expected = ["object", "null", "undefined", "undefined", "undefined", "undefined", "3", "0"].join("|");

describe("a nullable number in a JS file stays dynamic", () => {
  it("native", async () => {
    expect((await compileAndRun(source, "test.js")).trim()).toBe(expected);
  }, 120000);
  it("product path", async () => {
    expect((await compileAndRun(source, "test.js", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
