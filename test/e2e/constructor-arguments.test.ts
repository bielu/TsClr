import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("arguments in a class constructor", () => {
  it("holds what was passed, and can be spread to super()", async () => {
    const out = await compileAndRun(`
      class Base { a: any; b: any; constructor(a: any, b: any) { this.a = a; this.b = b; } }
      class Derived extends Base { n: number; constructor() { super(...arguments); this.n = arguments.length; } }
      class Later { read: () => any; constructor() { this.read = () => arguments[0]; } }
      const d = new (Derived as any)(1, 2);
      console.log(d.a, d.b, d.n, new (Later as any)("x").read());
    `);
    expect(out.trim()).toBe("1 2 2 x");
  }, 120000);
});
