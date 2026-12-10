import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// emitCall looked its callee up by name in a plain object of runtime helpers, so a call to the module's own function named
// hasOwnProperty, toString or valueOf found Object.prototype's method there and emitted no code: an invalid program.
const source = `
const own = Object.prototype.hasOwnProperty;
function hasOwnProperty(obj: any, key: string) { return own.call(obj, key); }
function toString(x: any) { return "<" + x + ">"; }
function valueOf(x: any) { return x * 2; }
function constructor(x: any) { return "c" + x; }
function run() {
  console.log([hasOwnProperty({ a: 1 }, "a"), hasOwnProperty({ a: 1 }, "b"), toString(5), valueOf(4), constructor(1)].join("|"));
}
run();`;
const expected = "true|false|<5>|8|c1";

describe("a call to a function named like an Object.prototype method", () => {
  it("native", async () => {
    expect((await compileAndRun(source, "main.ts")).trim()).toBe(expected);
  }, 120000);
  it("product path", async () => {
    expect((await compileAndRun(source, "main.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
