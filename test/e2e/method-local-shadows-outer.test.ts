import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// the member captured the outer one; a field initializer and the constructor shared names
const source = `
(function () { function n() { return "outer n"; } let v = "outer v"; const k = "go"; let seen: any[] = [];
  class A { x = [1]; [k](e: any) { if (this.x.length > 0) { let n: any = this.x.shift(); e(n); } else e(v); } m(q: any) { for (let n = 0; n < 1; n++) q(n); { const v = "inner"; q(v); } } both(q: any) { { let v = "in"; q(v); } q(v); q(n()); } static s(q: any) { if (q) { let n = 5; let v = 6; q(n + v); } } get g() { if (v) { let n = "gn"; return n; } return ""; } set w(q: any) { if (q) { let v = "wv"; q(v); } }
    constructor(q: any) { if (q) { let v = "cv"; q(v); let n = 3; q(() => n); } } f = () => { if (v) { let n = "fn"; return n; } }; t(q: any) { try { throw 1; } catch (v) { q(v); } function n2() { let n = "n2"; return n; } q(n2()); const h = () => { let v = 8; return () => v; }; q(h()()); for (const n of [7]) q(n); } }
  const q = (a: any) => seen.push(typeof a === "function" ? "fn:" + a() : a); const a: any = new A(q); a.go(q); a.go(q); a.m(q); a.both(q); A.s(q); seen.push(a.g, a.f()); a.w = q; a.t(q); console.log(seen.join()); const o = { [k](e: any) { if (e) { let n = 1; e(n); } }, r(e: any) { if (e) { let v = 2; e(v); } e(v); } }; seen = []; o.go(q); o.r(q); class B extends A { m(q: any) { super.m(q); if (q) { let n = "bn"; q(n); } } } new B(q).m(q); console.log(seen.join()); console.log(v, n()); })();
(function () { function n() { return "outer n"; } const c = "outer c"; class C { y = c + n(); z: any; constructor(r: any) { let c = "ctor c"; this.z = c + (() => c)() + r; const n = 2; this.z += n; } async as() { const c = await Promise.resolve("as"); let out = c; for (const n of [1, 2]) { await 0; out += n; } return out; } *gen() { const n = 1; yield n; const c = 2; yield c; } async *ag() { const n = "ag"; yield n; } static { } static q = c; get [c]() { const c = "acc"; return c; } } const i: any = new C("r"); console.log(i.y, i.z, (C as any).q, i["outer c"], [...i.gen()].join()); (async () => { let r = await i.as(); for await (const x of i.ag()) r += x; console.log(r); })(); })();
const mc = "module c"; let mq = "module q"; class M { z: any; a = mc; b = () => mq + mc; constructor(mq: string, z = mq + "!") { this.z = z; const mc = "own"; let r = mq + mc; for (const mc of [1]) r += mc; try { throw 2; } catch (mc) { r += mc; } const f = () => mc + mq; console.log(r, f(), this.a, this.b(), this.z); } } new M("param"); class N extends M { c = mc; constructor() { const mc = "n"; super(mc); console.log(this.c, mc); } } new N();
`;
const expected = `
cv,fn:3,1,outer v,0,inner,in,outer v,outer n,11,gn,fn,wv,1,n2,8,7
1,2,outer v,cv,fn:3,0,inner,bn
outer v outer n
outer couter n ctor cctor cr2 outer c acc 1,2
paramown12 ownparam module c module qmodule c param!
nown12 ownn module c module qmodule c n!
module c n
as12ag
`.trim();

describe("a class member's own variable", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`shadows a variable of the function around the class${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
