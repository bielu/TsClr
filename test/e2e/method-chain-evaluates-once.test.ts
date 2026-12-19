import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// the rewriting of super lost that the receiver is the object of the callee
const source = `
const log: string[] = []; const mk = (n: string): any => { log.push(n); return { next(m: string) { return mk(m); }, done() { log.push("done"); return this; }, v: n, maybe: null }; };
class A { hi() { return mk("hi"); } static st() { return mk("st"); } f: any; constructor() { this.f = 1; } }
class B extends A { a() { return super.hi().next("a").next("b").v; } b() { super.hi(); return mk("x").next("y").done().v; } static c() { super.st().next("s"); return mk("p").next("q").v; } constructor() { super(); const g = () => super.hi().next("ctor").next("c2").v; log.push(g()); mk("k").next("l").done(); } d = mk("field").next("f2").v; }
const t = (n: string, f: () => any) => { log.length = 0; let r; try { r = f(); } catch (e: any) { r = "ERR " + e.message; } console.log(n, r, log.join()); };
t("ctor", () => new B().d); const b = new B(); t("a", () => b.a()); t("b", () => b.b()); t("c", () => B.c());
const o: any = { __proto__: { p() { return mk("proto"); } }, q() { super.p().next("1").next("2"); return mk("o1").next("o2").done().v; } }; t("obj", () => o.q());
t("opt", () => mk("a")?.next("b")?.next("c")?.done()?.v); t("opt2", () => mk("a").next?.("b").next?.("c").v); t("opt3", () => mk("a")?.maybe?.next("b").next("c")); t("opt4", () => mk("a").maybe?.().x); t("idx", () => mk("a")["next"]("b")?.["next"]("c").v);
function loc() { class C extends A { z() { super.hi().next("z1").next("z2"); return mk("m").next("n").v; } } return new C().z(); } t("local", loc); const CE = class extends A { z() { return super.hi().next("z1").next("z2").v; } }; t("cexpr", () => new CE().z());
`;
const expected = `
ctor f2 field,f2,hi,ctor,c2,c2,k,l,done
a b hi,a,b
b y hi,x,y,done
c q st,s,p,q
obj o2 proto,1,2,o1,o2,done
opt c a,b,c,done
opt2 c a,b,c
opt3 undefined a
opt4 undefined a
idx c a,b,c
local n hi,z1,z2,m,n
cexpr z2 hi,z1,z2
`.trim();

describe("chained method calls", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`evaluate the object once, also where super is rewritten${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
