import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("a class declared in a function", () => {
  it("can name itself and the function's variables in its members", async () => {
    const out = await compileAndRun(`
      function make(): any {
        const outer = "o";
        class C {
          m() { return typeof C; }
          get g() { return typeof C; }
          static s() { return typeof C + outer; }
          static a() { return [1].map(() => typeof C)[0]; }
          static get sg() { return typeof C; }
        }
        return [new C().m(), new C().g, C.s(), C.a(), C.sg].join();
      }
      const E: any = class Named { static check(x: any) { return x instanceof Named; } };
      var F: any = class F { static count(xs: any[]) { return xs.filter(x => x instanceof F).length; } };
      console.log(make(), E.check(new E()), E.check(1), F.count([new F(), 1]));
    `);
    expect(out.trim()).toBe("function,function,functiono,function,function true false 1");
  }, 120000);
});
