import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("static members of a parent class", () => {
  it("are inherited by module, local and built-in subclasses", async () => {
    const out = await compileAndRun(`
      class A { static kind = "a"; static make() { return this.name; } }
      class B extends A {}
      class C extends B {}
      function local() {
        class P { static hello() { return "hello"; } }
        class Q extends P {}
        return Q.hello();
      }
      class Mine extends Array {}
      console.log(C.make(), C.kind, Object.getPrototypeOf(B) === A, local(), typeof Mine.isArray);
    `);
    expect(out.trim()).toBe("C a true hello function");
  }, 120000);
});
