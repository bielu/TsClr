import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The expected output is what Node prints; the order is not compared, because some lines come after an await
describe("default values scope", () => {
  for (const lowerAsync of [false, true]) {
    it("share the parameters and the outer variables with the functions in them" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
const t = (n: string, f: () => any) => { try { console.log(n, JSON.stringify(f())); } catch (e: any) { console.log(n, "threw", e.constructor.name); } };
t("arrow", () => ((x: any, y: any = [1, 2].map((z) => z * x)) => y)(3));
t("decl", () => { function f(a: any, b: any = () => a) { a = 5; return b(); } return f(1); });
t("later", () => { function f(a: any = () => b, b: any = 2) { return a(); } return f(); });
t("outer", () => { const k = 10; const f = (x: any, y: any = (() => () => x + k)()) => y(); return f(1); });
t("outer only in default arrow", () => { const k = 10; const f = (y: any = [1].map((z) => z + k)) => y; return f(); });
t("outer nested", () => { const k = 10; const f = () => (y: any = () => k) => y(); return f()(); });
t("own default of inner", () => { const k = 7; const f = () => { const g = (y: any = k) => y; return g(); }; return f(); });
t("inner default two levels", () => { const k = 7; const f = () => () => ((y: any = k) => y)(); return f()(); });
t("this", () => { const o: any = { n: 4, m(y: any = () => this.n) { return y(); } }; return o.m(); });
t("arguments", () => { function f(a: any, b: any = () => arguments.length) { return b(); } return (f as any)(1); });
t("new.target", () => { function F(this: any, b: any = () => new.target === undefined) { this.v = b(); } return [new (F as any)().v, (() => { const h = function (b: any = () => new.target === undefined) { return b(); }; return h(); })()]; });
t("self", () => { const f = function g(n: any, d: any = () => typeof g) { return d(); }; return f(1); });
t("pattern", () => { const f = ({ a, b = () => a }: any, [c, d = () => a + c]: any = [5]) => [b(), d()]; return f({ a: 1 }); });
class A { v: any; k = 3; constructor(a: any, b: any = () => a, c: any = () => this.k) { a = a + 1; this.v = [b(), c()]; } m(a: any, b: any = () => a + this.k) { return b(); } static s(a: any, b: any = () => [a, this.name]) { return b(); } get g() { return this.m(1); } }
t("class ctor", () => new A(1).v); t("class method", () => new A(1).m(2)); t("class static", () => A.s(2)); t("getter", () => new A(1).g);
t("local class", () => { const k = 8; class B { v: any; constructor(a: any, b: any = () => a + k, c: any = k) { this.v = [b(), c]; } m(a: any = k, b: any = () => a + k) { return [a, b()]; } static s(a: any = k, b: any = () => a * k) { return [a, b()]; } } return [new B(1).v, new B(1).m(), B.s()]; });
t("derived ctor", () => { class P { w: any; constructor(w: any) { this.w = w; } } class D extends P { v: any; constructor(a: any, b: any = () => a) { super(b()); this.v = b; } } const d = new D(4); return [d.w, d.v()]; });
t("class in default", () => { const f = (a: any, C: any = class { m() { return a; } }) => new C().m(); return f(6); });
t("generator", () => { function* g(a: any, b: any = () => a) { a++; yield b(); yield a; } return [...g(1)]; });
t("shared writes", () => { const f = (a: any, inc: any = () => { a++; }) => { inc(); inc(); return a; }; return f(1); });
t("write in body", () => { const f = (a: any, get: any = () => a) => { a = 9; return get(); }; return f(1); });
t("number", () => { function add(a: number, b: number = [1].reduce((s, z) => s + z * a, 0)) { return a + b; } return add(2); });
t("body closure too", () => { const f = (a: any, b: any = () => a) => { const c = () => ++a; c(); return [a, b()]; }; return f(1); });
t("body var same name", () => { const f = (a: any, b: any = () => a) => { var a2 = a; { let a = 50; a2 += a; } return [a2, b()]; }; return f(1); });
t("object method", () => { const o = { k: 2, m(a: any, b: any = { get: () => a * this.k }) { return b.get(); } }; return o.m(3); });
const asy = async (a: any, b: any = () => a, c: any = async () => { await 0; return a; }) => { a++; await 0; return [b(), await c()]; };
async function* ag(a: any, b: any = () => a) { yield b(); a++; await 0; yield b(); }
(async () => { console.log("async", JSON.stringify(await asy(1))); const r = []; for await (const x of ag(1)) r.push(x); console.log("async gen", JSON.stringify(r));
 try { await asy(undefined, (() => { throw new Error("x"); }) as any); } catch (e: any) { console.log("async threw", e.message); } })();
function top1(x: any, y: any = [1].map((z) => z * x)) { return y; } console.log(top1(5)); const top2 = (x: any, y: any = () => x) => y(); console.log(top2(6));
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`arrow [3,6]
decl 5
later 2
outer 11
outer only in default arrow [11]
outer nested 10
own default of inner 7
inner default two levels 7
this 4
arguments 1
new.target [false,true]
self "function"
pattern [1,6]
class ctor [2,3]
class method 5
class static [2,"A"]
getter 4
local class [[9,8],[8,16],[8,64]]
derived ctor [4,4]
class in default 6
generator [2,2]
shared writes 3
write in body 9
number 4
body closure too [2,2]
body var same name [51,1]
object method 6
[ 5 ]
6
async [2,2]
async gen [1,2]
async threw x`.split("\n").sort());
    }, 120000);
  }

  for (const lowerAsync of [false, true]) {
    it("can use what a destructured parameter before them declares, and not what the body declares" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
const t = (n: string, f: () => any) => { try { console.log(n, JSON.stringify(f())); } catch (e: any) { console.log(n, "threw", e.constructor.name); } };
t("pattern then default", () => { const f = ({ a }: any, b: any = a) => [a, b]; return f({ a: 1 }); });
t("pattern then arrow default", () => { const f = ([a]: any, b: any = () => a, { c = b() }: any = {}) => [a, c]; return f([1]); });
t("length", () => [((a: any, b = 1, c: any) => 0).length, (({ a }: any, b = 1) => 0).length, (({ a }: any, b: any) => 0).length, ((a: any, ...b: any[]) => 0).length]);
t("rest pattern", () => ((...[a, b]: any[]) => [a, b])(1, 2));
t("default sees outer, not body", () => { const k = 1; const f = (a: any = k) => { const k = 2; return [a, k]; }; return f(); });
t("arrow default sees outer, not body", () => { const k = 1; const f = (a: any = () => k) => { const k = 2; return [a(), k]; }; return f(); });
t("deep default", () => { const f = (a: any, b: any = (c: any = () => a) => c()) => b(); return f(8); });
t("iife default", () => ((a: any, b: any = ((x: any) => x + a)(1)) => b)(1));
t("assign to pattern parameter", () => { const f = ({ a }: any) => { a = a + 1; return a; }; return f({ a: 1 }); });
t("object setter pattern", () => { const o: any = { set x({ a, b = a }: any) { this.y = a + b; } }; o.x = { a: 2 }; return o.y; });
t("ctor pattern", () => { class C { constructor({ a }: any, public b: any = a, private c: any = () => a) { } r() { return [this.b, this.c()]; } } return new C({ a: 3 }).r(); });
t("pattern default uses outer same name as body", () => { const z = 1; const f = ({ a }: any, b: any = z + a) => { const q = b; return q; }; return f({ a: 1 }); });
t("undefined passed", () => { const f = ({ a }: any, b: any = a, c: number = 5) => [a, b, c]; return [f({ a: 1 }, undefined, 3), f({ a: 1 }, null)]; });
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`pattern then default [1,1]
pattern then arrow default [1,1]
length [1,1,2,1]
rest pattern [1,2]
default sees outer, not body [1,2]
arrow default sees outer, not body [1,2]
deep default 8
iife default 2
assign to pattern parameter 2
object setter pattern 4
ctor pattern [3,3]
pattern default uses outer same name as body 2
undefined passed [[1,1,3],[1,null,5]]`.split("\n").sort());
    }, 120000);
  }

  for (const lowerAsync of [false, true]) {
    it("can use super" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
const t = (n: string, f: () => any) => { try { console.log(n, JSON.stringify(f())); } catch (e: any) { console.log(n, "threw", e.constructor.name); } };
t("1", () => { class P { v() { return 1; } } class D extends P { v(a: any = super.v()) { return a + 10; } } return new D().v(); });
t("2", () => { class P { static s() { return 2; } } class D extends P { static s(a: any = super.s()) { return a + 10; } } return D.s(); });
t("3", () => { class P { v() { return 1; } } class D extends P { w(a: any = () => super.v()) { return a(); } } return new D().w(); });
t("4", () => { class P { v() { return 1; } } class D extends P { w() { const a = () => super.v(); return a(); } } return new D().w(); });
t("5", () => { class P { static s() { return 2; } } class D extends P { static s() { return (() => super.s())(); } } return D.s(); });
class P1 { v() { return 1; } } class D1 extends P1 { v(a: any = super.v()) { return a + 10; } w(a: any = () => super.v()) { return a(); } } t("super in default, module class", () => [new D1().v(), new D1().w()]);
t("super call default", () => { class P { constructor(public a: any) { } } class D extends P { constructor(a: any, b: any = a * 2) { super(b); } } return new D(2).a; });
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`1 11
2 12
3 1
4 1
5 2
super in default, module class [11,1]
super call default 4`.split("\n").sort());
    }, 120000);
  }
});
