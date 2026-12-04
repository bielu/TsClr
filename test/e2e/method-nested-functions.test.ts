import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("nested functions in class bodies", () => {
  it("can refer to themselves from methods, static methods and constructors", async () => {
    const output = await compileAndRun(`
      class R {
        made: any;
        constructor() {
          function g(): any { g = function () { return "ctor"; } as any; return (g as any)(); }
          this.made = g();
        }
        m() {
          function g(): any { g = function () { return "method"; } as any; return (g as any)(); }
          return g();
        }
        static s() {
          function count(n: number): number { return n === 0 ? 0 : 1 + count(n - 1); }
          return count(3);
        }
      }
      console.log(new R().made);
      console.log(new R().m());
      console.log(R.s());
    `);
    expect(output.trim().split("\n")).toEqual(["ctor", "method", "3"]);
  }, 120000);
});
