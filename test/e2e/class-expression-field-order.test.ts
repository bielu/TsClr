import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
class Root { kw: any; constructor(f: any) { this.kw = f; } }
const Declared = class extends Root { re: any; };
class Sub extends Declared { ns = ["x"]; re = /\d/g; }
const Valued = class Valued extends Root { re: any = undefined; seen = "valued"; };
class Sub2 extends Valued { re = "own"; }
const Plain = class extends Root { constructor(f: any) { super(f); (this as any).afterSuper = (this as any).kw; } own = "field"; };
class Sub3 extends Plain { more = (this as any).own + "!"; }
function run() {
  const a = new Sub({}) as any, b = new Sub2({}) as any, c = new Sub3("k") as any;
  console.log(String(a.re), Object.keys(a).join(","), b.re, b.seen, Object.keys(b).join(","), c.afterSuper, c.own, c.more);
}
run();`;
const expected = "/\d/g kw,re,ns own valued kw,re,seen k field field!";

describe("fields of a class expression with a parent", () => {
  it("are set when super() returns, so a field the parent declares does not overwrite the subclass's (native)", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("does the same through the product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
