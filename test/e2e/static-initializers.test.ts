import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The expected output is what Node prints
describe("static initializers", () => {
  for (const lowerAsync of [false, true]) {
    it("can use this and super" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
const t = (n: string, f: () => any) => { try { console.log(n, JSON.stringify(f())); } catch (e: any) { console.log(n, "threw", e.constructor.name, e.message); } };
class SP { static m() { return "m" + this.name; } static v = 5; } class SC extends SP { static x = super.m(); static y = (() => super.v)(); static z = this.x + "!"; } t("static super module", () => [SC.x, SC.y, SC.z]);
t("static super local", () => { class P { static m() { return "p" + this.name; } } class C extends P { static x = super.m(); static f = () => super.m(); } return [C.x, C.f()]; });
t("static this", () => { class A { static a = 1; static b = this.a + 1; static c = () => this.b; static d = function (this: any) { return this === undefined; }; static e = { f: () => this.a }; } return [A.b, A.c(), (0, A.d)(), A.e.f()]; });
t("static super chain", () => { class P { static get who() { return this.name; } static list = ["p"]; } class C extends P { static list = [...super.list, "c"]; static w = super.who; } class D extends C { static list = [...super.list, "d"]; } return [D.list, C.w]; });
t("static expr", () => { const C = class extends (class { static m() { return 7; } }) { static v = super.m(); }; return C.v; });
t("1", () => { const C = class { static a = 1; static v = this.a; }; return C.v; });
t("2", () => { class P { static m() { return 7; } } const C = class extends P { static v = super.m(); }; return C.v; });
t("3", () => { const C = class N { static a = 1; static v = this.a; }; return C.v; });
t("4", () => { const C = class { static a = 1; static v = () => this.a; }; return C.v(); });
t("5", () => { const C = class { static a = 1; static v() { return this.a; } }; return C.v(); });
const D = class { static a = 1; static v = this.a; }; t("6", () => D.v);
t("7", () => { class P { static m() { return 7; } } const C = class extends P { static v() { return super.m(); } }; return C.v(); });
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`static super module ["mSC",5,"mSC!"]
static super local ["pC","pC"]
static this [2,2,true,1]
static super chain [["p","c","d"],"C"]
static expr 7
1 1
2 7
3 1
4 1
5 1
6 1
7 7`.split("\n").sort());
    }, 120000);
  }
});
