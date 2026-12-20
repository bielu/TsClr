import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The expected output is what Node prints
describe("use before declaration", () => {
  for (const lowerAsync of [false, true]) {
    it("is a ReferenceError, and assigning to a constant is a TypeError" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
const t = (n: string, f: () => any) => { try { console.log(n, JSON.stringify(f())); } catch (e: any) { console.log(n, "threw", e.constructor.name, e.message); } };
t("closure let", () => { const f = () => z; const r = f(); let z = 1; return r; });
t("closure const", () => { const r = [1].map(() => z); const z = 1; return r; });
t("direct", () => { const r = (z as any); const z = 1; return r; });
t("block", () => { { const g = () => q; const r = g(); let q = 1; return r; } });
t("later ok", () => { const g = () => q; let q = 1; return g(); });
t("no init", () => { const g = () => q; let q: any; return g() === undefined; });
t("loop", () => { const r: any[] = []; for (const i of [1, 2]) { const g = () => q; try { r.push(g()); } catch (e: any) { r.push(e.name); } const q = i; r.push(g()); } return r; });
t("class", () => { const g = () => new C(); const r = g(); class C { } return r; });
t("const write", () => { const f = () => { (kk as any) = 2; }; const kk = 1; f(); return kk; });
t("const write 2", () => { const kk = 1; const f = () => { (kk as any)++; }; f(); return kk; });
t("const write block", () => { { const kk = 1; (kk as any) = 2; return kk; } });
t("const write loop", () => { for (const x of [1]) { (x as any) = 2; } return 1; });
t("write early", () => { const f = () => { z = 2; }; f(); let z = 1; return z; });
t("typeof early", () => { const f = () => typeof z; f(); let z = 1; return z; });
t("self", () => { const a: any = (() => a)(); return a; });
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`closure let threw ReferenceError Cannot access 'z' before initialization
closure const threw ReferenceError Cannot access 'z' before initialization
direct threw ReferenceError Cannot access 'z' before initialization
block threw ReferenceError Cannot access 'q' before initialization
later ok 1
no init true
loop ["ReferenceError",1,"ReferenceError",2]
class threw ReferenceError Cannot access 'C' before initialization
const write threw TypeError Assignment to constant variable.
const write 2 threw TypeError Assignment to constant variable.
const write block threw TypeError Assignment to constant variable.
const write loop threw TypeError Assignment to constant variable.
write early threw ReferenceError Cannot access 'z' before initialization
typeof early threw ReferenceError Cannot access 'z' before initialization
self threw ReferenceError Cannot access 'a' before initialization`.split("\n").sort());
    }, 120000);
  }

  for (const lowerAsync of [false, true]) {
    it("is found in helpers, patterns, classes and async functions, and only there" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
const t = (n: string, f: () => any) => { try { console.log(n, JSON.stringify(f())); } catch (e: any) { console.log(n, "threw", e.constructor.name, e.message); } };
t("new chain", () => { const g = () => new C.D(1).v; const ok = () => new C.D(1); let early; try { g(); } catch (e: any) { early = e.message; } class C { static D = class { v: any; constructor(v: any) { this.v = v; } }; } return [early, g(), ok().v]; });
t("pattern", () => { const f = () => [a, c]; let early; try { f(); } catch (e: any) { early = e.name; } const { a, b: { c = 5 } = {} as any, ...rest } = { a: 1, d: 2 } as any, plain = 3, [x, , y] = [7, 8, 9]; return [early, f(), rest, plain, x, y]; });
t("no semicolons", () => { const f = () => z
  let r = 1
  try { f() } catch { r = 2 }
  const { z } = { z: 4 }
  let q
  return [r, f(), q] });
t("compound const", () => { const c: any = 0, d: any = 1; const r: any[] = []; for (const f of [() => { (c as any) += 1; }, () => { (c as any) ||= 1; }, () => { (d as any) ||= 1; }, () => { (d as any) &&= 2; }, () => --(c as any)]) { try { f(); r.push("ok"); } catch (e: any) { r.push(e.message); } } return r; });
t("nested assign", () => { let r = ""; const f = () => { a = b = 2; }; try { f(); } catch (e: any) { r = e.message; } let a = 0, b = 0; f(); return [r, a, b]; });
t("update", () => { let r = ""; const f = () => a++ + ++a; try { f(); } catch (e: any) { r = e.message; } let a = 1; return [r, f(), a]; });
t("shorthand", () => { const f = () => ({ a, b: a }); let r; try { f(); } catch (e: any) { r = e.message; } let a = 1; return [r, f()]; });
t("targets", () => { const f = () => { [a, b.x] = [1, 2]; ({ a, c: b.y = 4 } = { a: 3 } as any); for (a of [8]) { } return a; }; const g = () => a; let r; try { g(); } catch (e: any) { r = e.message; } let a = 0, b: any = {}; f(); return [r, a, b]; });
t("helper first", () => { const helper = () => value + other(); function other() { return later; } const value = 1; const later = 2; return helper(); });
t("helper early", () => { const helper = () => other(); function other() { return later; } const r = [1].map(() => { try { return helper(); } catch (e: any) { return e.message; } }); const later = 2; return [r, helper()]; });
t("recursion", () => { const fact = (n: number): number => n <= 1 ? 1 : n * fact(n - 1); return fact(5); });
t("subscription", () => { const on = (cb: any) => { const off = () => "off"; setTimeout(cb, 0); return off; }; const off = on(() => console.log("later", off())); return 1; });
t("class refs", () => { const a = new A(); class A { make() { return new A(); } static s = 1; } return a; });
t("class holder", () => { class A { v() { return k; } } const k = 3; return new A().v(); });
t("class early use", () => { class A { v = k; } const a = new A(); const k = 3; return a; });
t("numbers", () => { const f = () => n; let early = 0; try { f(); } catch { early = 1; } let n = 0; for (let i = 0; i < 5; i++) n += i; return [early, n, f()]; });
t("shadow", () => { const f = (z: any) => z; const r = f(1); const g = () => { const z = 5; return z; }; const r2 = g(); let z = 2; return [r, r2, z]; });
t("member names", () => { const o: any = { z: 1, get y() { return this.z; } }; const r = o.z + o.y; z: for (;;) { break z; } const z = 3; const y = 4; return r + z + y; });
t("directive", () => { "use strict"; const f = () => q; try { f(); } catch (e: any) { return e.message; } const q = 1; return q; });
{ const f = () => w; try { f(); } catch (e: any) { console.log("top block", e.message); } const w = 1; console.log(f()); }
(async () => { const f = () => v; try { f(); } catch (e: any) { console.log("async", e.message); } const v = await Promise.resolve(3); console.log(f()); const k = 1; try { (k as any) = await Promise.resolve(2); } catch (e: any) { console.log("async const", e.message); } 
  const { p, u } = await Promise.resolve({ p: 1, u: () => p }); console.log(u === undefined, p); for await (const x of [1, 2]) { const h = () => s + x; try { h(); } catch (e: any) { console.log("loop", x, e.name); } const s = await x; console.log(h()); } })();
function* gen() { const f = () => v; try { f(); } catch (e: any) { yield e.message; } const v: any = yield 1; yield f(); } const it = gen(); console.log(it.next().value, it.next().value, it.next(7).value);
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`new chain ["Cannot access 'C' before initialization",1,1]
pattern ["ReferenceError",[1,5],{"d":2},3,7,9]
no semicolons [2,4,null]
compound const ["Assignment to constant variable.","Assignment to constant variable.","ok","Assignment to constant variable.","Assignment to constant variable."]
nested assign ["Cannot access 'b' before initialization",2,2]
update ["Cannot access 'a' before initialization",4,3]
shorthand ["Cannot access 'a' before initialization",{"a":1,"b":1}]
targets ["Cannot access 'a' before initialization",8,{"x":2,"y":4}]
helper first 3
helper early [["Cannot access 'later' before initialization"],2]
recursion 120
subscription 1
class refs threw ReferenceError Cannot access 'A' before initialization
class holder 3
class early use threw ReferenceError Cannot access 'k' before initialization
numbers [1,10,10]
shadow [1,5,2]
member names 9
directive "Cannot access 'q' before initialization"
top block Cannot access 'w' before initialization
1
async Cannot access 'v' before initialization
Cannot access 'v' before initialization 1 7
3
async const Assignment to constant variable.
false 1
loop 1 ReferenceError
2
loop 2 ReferenceError
4
later off`.split("\n").sort());
    }, 120000);
  }
});
