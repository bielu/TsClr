import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The expected output is what Node prints; the order is not compared, because some lines come after an await
describe("top level block closures", () => {
  for (const lowerAsync of [false, true]) {
    it("see the variables of the block" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
{ const a = 1; (() => console.log("arrow", a))(); }
{ const a = 1, b = 2; const { c, d: [e] } = { c: 3, d: [4] }; (() => console.log("many", a, b, c, e))(); }
{ { let a = 1; const inc = () => { a++; }; inc(); a += 5; inc(); console.log("deep", a); } }
const later: any[] = []; { let n = 0; later.push(() => ++n, () => n); } later[0](); later[0](); console.log("escapes", later[1]());
{ async function f() { await 0; return v; } const v = "late"; f().then((x) => console.log("async", x)); }
{ const k = 3; class C { static s = k; x = k + 1; [\`m\${k}\`]() { return k; } constructor(public y = k) {} static st() { return k; } get g() { return () => k; } } const c: any = new C(); console.log("class", C.s, c.x, c.m3(), c.y, C.st(), c.g()); class D extends C { z() { return super.g() + k; } } console.log("derived", (new D() as any).z()); }
{ const E = class Foo { who() { return Foo.name; } }; console.log("expr", new E().who()); }
{ function h() { return typeof h + w; } const w = "!"; console.log("fn", h()); const o = { m() { return w + h(); } }; console.log("obj", o.m()); }
if (later.length) { const s = 1; const f = () => s; console.log("if", f()); } else { const s = 2; console.log(s); }
{ const x = 1; { const x = 2; { const x = 3; console.log("nest", (() => x)()); } console.log("nest", (() => x)()); } console.log("nest", (() => x)()); }
const shadow = "outer"; { const shadow = "inner"; console.log("shadow", (() => shadow)()); } console.log("shadow", (() => shadow)()); function readsOuter() { return shadow; } console.log(readsOuter());
try { { const t = 1; (() => { throw new Error("t" + t); })(); } } catch (e: any) { { const m = e.message; console.log("catch", (() => m)()); } }
{ function* g() { yield q; yield q * 2; } const q = 4; console.log("gen", [...g()].join()); }
{ const set = new Set([1]); const has = (v: any) => set.has(v); console.log("builtin", has(1), has(2)); }
{ let u = 1; const f = (p = () => u) => p(); u = 2; console.log("default", f()); }
lab: { const l = 5; const f = () => l; if (f() === 5) break lab; console.log("no"); }
if (true) { var hoisted = 7; } function readsVar() { return hoisted; } console.log("var in block", readsVar(), (() => hoisted)());
for (var vi = 0; vi < 2; vi++) { var inLoop = vi; } function readsLoopVar() { return vi + inLoop; } console.log("var in for", readsLoopVar());
switch (1 as number) { case 1: { const sw = 1; console.log("switch", (() => sw)()); } }
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`arrow 1
many 1 2 3 4
deep 8
escapes 2
class 3 4 3 3 3 3
derived 6
expr Foo
fn function!
obj !function!
if 1
nest 3
nest 2
nest 1
shadow inner
shadow outer
outer
catch t1
gen 4,8
builtin true false
default 2
var in block 7 7
var in for 3
switch 1
async late`.split("\n").sort());
    }, 120000);
  }

  for (const lowerAsync of [false, true]) {
    it("see a var of a statement, and functions see themselves" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
if (true) { function h2(n: number): any { return n ? h2(n - 1) : "end"; } console.log(h2(2)); }
{ function e1(n: number): any { return n ? o1(n - 1) : "e"; } function o1(n: number): any { return n ? e1(n - 1) : "o"; } console.log(e1(3), [1].map(() => e1(2)).join()); }
for (var v of [1, 2]) { var w = v * 2; } function rv() { return v + w; } console.log(rv()); for (var p in { z: 1 }) { } function rp() { return p; } console.log(rp()); v = 10; console.log(rv());
if (false) { var never = 1; } function rn() { return typeof never; } console.log(rn());
try { var inTry = 1; throw 1; } catch { var inCatch = 2; } function rt() { return inTry + inCatch; } console.log(rt());
{ class Base { static n = "B"; hi() { return "hi " + this.constructor.name; } } class Kid extends Base { constructor() { super(); } hi() { return super.hi() + Kid.n; } } console.log(new Kid().hi()); }
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`end
o e
6
z
14
undefined
3
hi KidB`.split("\n").sort());
    }, 120000);
  }
});
