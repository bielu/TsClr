import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("extending a function held in a module variable", () => {
  it("runs the parent on super()", async () => {
    const out = await compileAndRun(`
      function make() { return function Base(n: number) { this.n = n; }; }
      const Base: any = make();
      function Old() { this.old = true; }
      class Derived extends Base { constructor() { super(3); } }
      class FromFunction extends Old {}
      console.log((new Derived() as any).n, (new FromFunction() as any).old);
    `);
    expect(out.trim()).toBe("3 true");
  }, 120000);
});
