import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The expected output is what Node prints
describe("built in subclasses", () => {
  for (const lowerAsync of [false, true]) {
    it("keep the state of the built-in, with and without a constructor" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
const t = (n: string, f: () => any) => { try { console.log(n, JSON.stringify(f())); } catch (e: any) { console.log(n, "threw", e.constructor.name, e.message); } };
t("map", () => { class M extends Map { twice(k: any) { return this.get(k) * 2; } } const m = new M([["a", 1]]); m.set("b", 2); return [m.size, m.twice("b"), [...m.keys()], m instanceof Map, m instanceof M, m.constructor.name]; });
t("map ctor", () => { class M extends Map { tag = 1; constructor(e: any) { super(e); } } const m: any = new M([["a", 1]]); return [m.size, m.tag, m.get("a")]; });
t("set", () => { class S extends Set { has2(v: any) { return super.has(v); } add(v: any) { return super.add(v + 1); } } const s = new S(); s.add(1); return [s.size, s.has2(2), [...s]]; });
t("weakmap", () => { class W extends WeakMap { } const w = new W(); const k = {}; w.set(k, 1); return w.get(k); });
class MT extends EventTarget { n = 1; fire() { this.dispatchEvent(new Event("go")); } } t("event target", () => { const e = new MT(); let c = 0; e.addEventListener("go", () => c++); e.fire(); e.fire(); return [c, e.n, e instanceof EventTarget]; });
t("event target ctor", () => { class T extends EventTarget { constructor() { super(); } } const e = new T(); let c = 0; e.addEventListener("go", (ev: any) => { c += ev.target === e ? 1 : 100; }); e.dispatchEvent(new Event("go")); return c; });
class M1 extends Map<any, any> { log: any[] = []; constructor(entries?: any) { super(entries); this.log.push(this.size); } add(k: any) { this.set(k, k); return this; } get first() { return [...this.keys()][0]; } }
class M2 extends M1 { extra = () => this.size; constructor() { super([["x", 1]]); if (this.size) return; this.log.push("no"); } }
t("map module", () => { const m = new M2(); m.add("y"); return [m.size, m.first, m.log, m.extra(), m instanceof M2, m instanceof M1, m instanceof Map, Object.keys(m)]; });
t("map local levels", () => { class A extends Map { n = 1; } class B extends A { f = () => this.get("a"); constructor(e: any) { super(e); if (e) { this.n = 2; return; } } } const b = new B([["a", 3]]); return [b.n, b.f(), b.size, b instanceof B, Object.keys(b)]; });
t("class expression", () => { const C = class extends Set { twice() { return this.size * 2; } }; const c = new C([1, 2]); return [c.twice(), C.name]; });
t("es5 parent", () => { const Base: any = function (this: any, x: any) { this.x = x; this.self = () => this; }; Base.prototype.hi = function () { return "hi" + this.x; }; class D extends Base { y = 1; constructor() { super(4); } } const d: any = new D(); return [d.hi(), d.self() === d, d.y]; });
t("new target", () => { class P { nt: any; constructor() { this.nt = new.target.name; } } class Q extends P { } class R extends Q { constructor() { super(); } } return [new P().nt, new Q().nt, new R().nt]; });
t("parent returns proxy", () => { class P { a = 1; constructor() { return new Proxy(this, { get: (x: any, k) => k === "z" ? 26 : x[k] }); } } class Q extends P { b = 2; } const q: any = new Q(); return [q.z, q.a, q.b]; });
t("event once", () => { class T extends EventTarget { } const e = new T(); let n = 0; e.addEventListener("a", () => n++, { once: true }); e.dispatchEvent(new Event("a")); e.dispatchEvent(new Event("a")); return n; });
class Ev extends Event { data: any; constructor(d: any) { super("msg", { cancelable: true }); this.data = d; } } t("event subclass", () => { const e = new EventTarget(); let r: any; e.addEventListener("msg", (x: any) => { r = [x.data, x.type, x instanceof Ev]; x.preventDefault(); }); const ok = e.dispatchEvent(new Ev(3)); return [r, ok]; });
t("super arrow", () => { class A { v = 1; } class B extends A { constructor() { const s = () => super(); s(); } } return new B().v; });
t("abort", () => { class C extends AbortController { x = 1; } const c = new C(); c.abort("r"); return [c.signal.aborted, c.signal.reason, c.x]; });
t("uint8", () => { class B extends Uint8Array { sum() { let s = 0; for (const x of this) s += x; return s; } } const b = new B([1, 2, 3]); return [b.sum(), b.length, b instanceof B]; });
t("date regexp", () => { class D extends Date { y() { return this.getUTCFullYear(); } } class R extends RegExp { t2(s: string) { return this.test(s); } } return [new D(0).y(), new R("a").t2("cat")]; });
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`map [2,4,["a","b"],true,true,"M"]
map ctor [1,1,1]
set [1,true,[2]]
weakmap 1
event target [2,1,true]
event target ctor 1
map module [2,"x",[1],2,true,true,true,["log","extra"]]
map local levels [2,3,1,true,["n","f"]]
class expression [4,"C"]
es5 parent ["hi4",true,1]
new target ["P","Q","R"]
parent returns proxy [26,1,2]
event once 1
event subclass [[3,"msg",true],false]
super arrow 1
abort [true,"r",1]
uint8 [6,3,true]
date regexp [1970,true]`.split("\n").sort());
    }, 120000);
  }

  for (const lowerAsync of [false, true]) {
    it("that replace the then of a promise are asked through it" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
class Lazy extends Promise<any> { run: any; static count = 0; static get [Symbol.species]() { return Promise; } constructor(run: any) { super((r: any) => r(null)); this.run = run; } then(a?: any, b?: any): any { Lazy.count++; return this.run().then(a, b); } }
const ok = () => new Lazy(() => Promise.resolve("v")), bad = () => new Lazy(() => Promise.reject(new Error("e")));
(async () => {
  console.log("await", await ok(), Lazy.count);
  console.log("catch", await bad().catch((e: any) => e.message), await ok().catch(() => 1));
  console.log("super then", ok().finally(() => 1) instanceof Lazy);
  console.log("finally", await ok().finally(() => 2), await bad().finally(() => 2).catch((e: any) => e.message));
  console.log("all", (await Promise.all([ok(), 2, Promise.resolve(3)])).join(), (await Promise.allSettled([bad(), ok()])).map(x => x.status).join(), await Promise.race([ok()]), await Promise.any([bad(), ok()]));
  console.log("resolve", await Promise.resolve(ok()), Promise.resolve(ok()) instanceof Lazy);
  console.log("return", await (async () => ok())(), await new Promise(r => r(ok())));
  try { await bad(); } catch (e: any) { console.log("throws", e.message); }
})();
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`await v 1
catch e v
super then false
finally v e
all v,2,3 rejected,fulfilled v v
resolve v false
return v v
throws e`.split("\n").sort());
    }, 120000);
  }

  for (const lowerAsync of [false, true]) {
    it("work for promises" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
class MP extends Promise<any> { hi() { return "hi"; } }
(async () => { const p = new MP((r: any) => r(5)); console.log("promise", p.hi(), await p, p instanceof MP, p.then((x: any) => x) instanceof MP, MP.resolve(1) instanceof MP);
  class P2 extends Promise<any> { tag: any; constructor(ex: any) { super(ex); this.tag = 1; } } console.log("promise ctor", await new P2((r: any) => setTimeout(() => r(6), 1)), new P2(() => {}).tag);
  try { await MP.reject(new Error("no")); } catch (e: any) { console.log("promise reject", e.message); } })();
(async () => { class P extends Promise<any> { static make(v: any) { return this.resolve(v); } } const p = P.make(3); console.log("promise make", p instanceof P, await p, await P.reject(1).catch((x: any) => x + 1), (await P.all([p, 4])).join());
  class Q extends Promise<any> { constructor(e: any) { super(e); } } try { await new Q((_: any, r: any) => r(new Error("bad"))); } catch (e: any) { console.log("promise rejects", e.message); } console.log("finally", await new Q((r: any) => r(1)).finally(() => 2)); })();
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`promise hi 5 true true true
promise make true 3 2 3,4
promise rejects bad
finally 1
promise ctor 6 1
promise reject no`.split("\n").sort());
    }, 120000);
  }

  it("are arrays, with getters that see the array", async () => {
    const out = await compileAndRun(`
class L extends Array { constructor(...a: any[]) { super(...a); } get last() { return this[this.length - 1]; } }
class M extends Array { total = 5; }
const l: any = new L(); l.push(4, 5); console.log(l.length, l[1], String(l[2]), l.last, Array.isArray(l), l instanceof L, JSON.stringify(l));
const m: any = new M(); m.push(1); m[2] = 3; console.log(m.length, m.total, m.join("-"), [...m].length, m instanceof Array);
for (const x of l) console.log(x); l.length = 1; console.log(l.length, l.last);
export {};
`);
    expect(out.trim()).toBe(`2 5 undefined 5 true true [4,5]
3 5 1--3 3 true
4
5
1 4`);
  }, 120000);
});
