import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("a class expression that extends and declares no constructor", () => {
  it("passes its arguments to the parent", async () => {
    const out = await compileAndRun(`
      class R { f: any; constructor(f: any, g: any) { this.f = f + g; } }
      const M: any = class extends R {};
      const S: any = class extends M { v = "field"; };
      class D extends S {}
      function local() {
        class P { x: any; constructor(x: any) { this.x = x; } }
        const Q: any = class extends P {};
        return new Q("q").x;
      }
      console.log(new S("a", "b").f, new S("a", "b").v, new D("c", "d").f, local());
    `);
    expect(out.trim()).toBe("ab field cd q");
  }, 120000);
});
