import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("a loop with an empty body in a method of a class declared inside a function", () => {
  it("while", async () => {
    const o = await compileAndRun(`
      function make() {
        class A { f() { return 1; } }
        class B extends A { g() { let i = 0; while (i++ < 3); return super.f() + i; } }
        return new B().g();
      }
      console.log(make());`);
    expect(o.trim()).toEqual("5");
  }, 120000);
  it("do while, for and if", async () => {
    const o = await compileAndRun(`
      function make() {
        class A { f() { return 1; } }
        class B extends A {
          g() {
            let i = 0;
            do ; while (i++ < 2);
            for (let j = 0; j < 2; j++);
            if (i > 100) ; else i++;
            return super.f() + i;
          }
        }
        return new B().g();
      }
      console.log(make());`);
    expect(o.trim()).toEqual("5");
  }, 120000);
});
