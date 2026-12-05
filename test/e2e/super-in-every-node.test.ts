import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("super", () => {
  it("is found in static and instance methods wherever it sits", async () => {
    const out = await compileAndRun(`
      class B {
        static is(v) { return v > 0; }
        get(v) { return v; }
      }
      class C extends B {
        static is(v) { return super.is(v) && v > 1; }
        static kind() { return typeof super.is(1) + \` \${super.is(2)}\`; }
        and(v) { return v > 0 && super.get(v); }
        either(v) { return super.get(0) || v; }
        spread() { return [...super.get([1, 2])].length; }
        guarded() {
          try { return super.get("try"); } finally { super.get("finally"); }
        }
        each() { const out = []; for (const x of super.get(["of"])) out.push(x); return out.join(); }
      }
      console.log(C.is(2), C.is(1), C.kind());
      const c = new C();
      console.log(c.and(3), c.either(4), c.spread(), c.guarded(), c.each());
    `, "main.js");
    expect(out.trim()).toBe("true false boolean true\n3 4 2 try of");
  }, 120000);
});
