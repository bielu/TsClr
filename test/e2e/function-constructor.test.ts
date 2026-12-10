import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Code generation from strings is not available to compiled code; the constructor says so, as a host that forbids it does
const source = `
function allowsEval(): boolean {
  try { const F = Function; new F(""); return true; } catch { return false; }
}
function run() {
  let name = "none", viaCall = "none";
  try { new Function("a", "return a"); } catch (e: any) { name = e.name; }
  try { Function("return 1"); } catch (e: any) { viaCall = e.name; }
  console.log(allowsEval(), name, viaCall, typeof Function.prototype.call);
}
run();`;

describe("the Function constructor", () => {
  it("throws an EvalError, so that a library probing for eval sees it is not available (native)", async () => {
    expect((await compileAndRun(source)).trim()).toBe("false EvalError EvalError function");
  }, 120000);
  it("does the same through the product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe("false EvalError EvalError function");
  }, 120000);
});
