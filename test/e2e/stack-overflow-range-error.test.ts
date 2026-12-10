import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
function depth(n: any): any { return depth(n + 1) + 1; }
class Walker { walk(n: any): any { return this.walk(n + 1) + 1; } }
function run() {
  const out: string[] = [];
  try { depth(0); out.push("no error"); } catch (e: any) { out.push(e.name + ":" + e.message); }
  try { new Walker().walk(0); out.push("no error"); } catch (e: any) { out.push((e instanceof RangeError) + ""); }
  const seen = new WeakSet<object>();
  const escape = (v: any): any => (typeof v === "object" && v !== null ? (seen.has(v) ? escape(v) : (seen.add(v), escape({ ...v }))) : v);
  try { escape({ a: 1 }); out.push("no error"); } catch (e: any) { out.push(e.name); }
  console.log(out.join("|"));
}
run();`;
const expected = "RangeError:Maximum call stack size exceeded|true|RangeError";

describe("runaway recursion", () => {
  it("is a RangeError a script can catch", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("does the same through the product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
