import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
class K { constructor() { (this as any).nt = new.target === K; } }
class Sub extends K { constructor() { super(); (this as any).sub = new.target === Sub; } }
class Arrow { ok: boolean; constructor() { const f = () => new.target; this.ok = f() === Arrow; } }
class Abstract { constructor() { if (new.target === Abstract) throw new TypeError("abstract"); } }
class Concrete extends Abstract {}
function Plain(this: any) { return new.target === undefined ? "called" : "constructed"; }
function run() {
  let abstractError = "none";
  try { new Abstract(); } catch (e: any) { abstractError = e.message; }
  new Concrete();
  console.log((new K() as any).nt, (new Sub() as any).sub, new Arrow().ok, abstractError, (Plain as any)(), (new (Plain as any)() instanceof Plain));
}
run();`;
const expected = "true true true abstract called true";

describe("new.target in a class constructor", () => {
  it("is the class that new was applied to, also in an arrow and for the abstract class idiom (native)", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("does the same through the product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
