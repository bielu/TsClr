import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("a class expression whose member names are computed from a local variable", () => {
  const src = `
    (function () {
      let step = Symbol("step"), twice = "twice";
      var C = class {
        [step](x: number) { return x + 1; }
        static [twice] = 5;
        get [Symbol.toStringTag]() { return "C"; }
      }, D = class { [twice]() { return 2; } };
      console.log(new C()[step](1), (C as any)[twice], new D()[twice]());
    })();`;

  it("reads the local where the class is defined", async () => {
    expect((await compileAndRun(src)).trim()).toBe("2 5 2");
  }, 120000);

  it("does so after the Babel lowering too", async () => {
    expect((await compileAndRun(src, "test.ts", {}, { lowerAsync: true })).trim()).toBe("2 5 2");
  }, 120000);
});
