import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Suspended by .NET (Async/GeneratorObject.cs)
const source = `
function main() {
const L: any[] = []; const O = (...a: any[]) => console.log(a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" "));
const T = (n: string, f: () => any) => { try { const r = f(); O(n, r === undefined ? "undefined" : r); } catch (e: any) { O(n, "threw", e?.message ?? String(e)); } };
function* a(x: number, { y = 2 }: any = {}) { O("start"); const r = yield x; O("got", r ?? "none"); try { const q: any = yield y; O("q", q); } catch (e: any) { O("caught", e.message ?? e); yield "c"; } finally { O("fin"); yield "f"; O("fin2"); } return 9; }
{ const g = a(1); T("n", () => g.next()); T("n", () => g.next("R" as any)); T("t", () => g.throw(new Error("E"))); T("n", () => g.next()); T("n", () => g.next()); T("n", () => g.next()); T("t", () => g.throw(new Error("late"))); T("r", () => g.return(4 as any)); }
{ const g = a(1); g.next(); g.next(); T("r", () => g.return(5 as any)); T("n", () => g.next()); T("n", () => g.next()); }
{ const g = a(1); T("r0", () => g.return(5 as any)); T("n", () => g.next()); const h = a(1); T("t0", () => h.throw(new Error("x"))); T("n", () => h.next()); }
T("default throws", () => { (function* (z = (() => { throw new Error("D"); })()) { yield z; } as any)(); });
{ let self: any; function* r() { try { self.next(); } catch (e: any) { O(e.constructor.name, e.message); } yield 1; } self = r(); T("running", () => self.next()); }
function* over() { try { yield 1; } finally { return 7; } } { const g = over(); g.next(); T("over", () => g.return(3 as any)); }
function* over2() { try { yield 1; } finally { yield 2; return 7; } } { const g = over2(); g.next(); T("over2", () => g.return(3 as any)); T("over2", () => g.next()); }
function* brk() { for (const i of [1, 2, 3]) { try { yield i; } finally { yield "x" + i; if (i === 2) break; } } return "end"; } T("brk", () => [...brk()]); { const g = brk(); g.next(); g.return("R" as any); T("brk r", () => g.next()); }
function* closures() { const fs: any[] = []; for (let i = 0; i < 3; i++) { fs.push(() => i); yield i; if (i === 1) continue; for (const k of ["p", "q"]) { fs.push(() => k + i); yield k; if (k === "q" && i === 2) return fs.map(f => f()); } } }
{ const g = closures(); let r: any; const seen = []; while (!(r = g.next()).done) seen.push(r.value); O("closures", seen, r.value); } { const g = closures(); g.next(); T("closures return", () => g.return("X" as any)); T("after", () => g.next()); }
function* closTry() { for (let i = 0; i < 2; i++) { const f = () => i; try { yield f(); } finally { O("closed", f()); yield "f" + f(); } } } { const g = closTry(); g.next(); T("ct", () => g.return("X" as any)); T("ct", () => g.next()); }
const inner = { [Symbol.iterator]() { let n = 0; return { next(v: any) { O("in", v ?? "u"); return { value: n++, done: n > 3, extra: 1 }; }, return(v: any) { O("ret", v); return { value: "rv", done: true }; } }; } };
function* del(it: any) { try { const r = yield* it; O("result", r); } catch (e: any) { O("del", e.constructor.name); } } { const g = del(inner); T("d", () => g.next("no" as any)); T("d", () => g.next("A" as any)); T("d", () => g.return("B" as any)); }
{ const g = del(inner); g.next(); T("no throw", () => g.throw(new Error("zz"))); } T("del gen", () => [...del(a(1))]); T("del str", () => [...del("héy")]);
{ const g = del(a(1)); g.next(); g.next(); T("thr in", () => g.throw(new Error("into"))); T("r in", () => g.return("out" as any)); T("r in", () => g.next()); }
function* close() { for (const x of a(1)) { O("x", x); yield x; return "early"; } } T("close", () => [...close()]);
function* destr(): any { const [p, q] = [yield "p", yield "q"]; let o: any = {}; [o.a, o.b = yield "dflt"] = [1]; return [p, q, o]; } { const g = destr(); g.next(); g.next(1); T("d3", () => g.next(2)); T("d4", () => g.next(3)); }
function* exprs(): any { const s = \`\${yield 1}-\${yield 2}\`; const o = { [yield 3]: yield 4, ...(yield 5) }; const c = (yield 6) ? yield 7 : 0; return [s, o, c, (yield 8)?.x ?? (yield 9), Math.max(1, yield 10, 3), (yield 11) && (yield 12)]; } { const g = exprs(); let v: any = g.next(), n = 0; while (!v.done) { n++; v = g.next(n === 5 ? { sp: 1 } : n); } O("exprs", v.value); }
class K { #n = 2; *[Symbol.iterator]() { for (let i = 0; i < this.#n; i++) yield i; yield* this.more(); } *more() { yield arguments.length; yield new.target === undefined; } static *s() { yield this.name; } get g() { return [...this]; } }
T("class", () => [...new K(), ...K.s(), ...new K().g]); const obj = { *m(x: any) { yield x; yield this.v; }, v: 3 }; T("obj", () => [...obj.m(1)]);
function* P() { } (P.prototype as any).hi = () => "hi"; const p: any = P(); T("proto", () => [p.hi(), p instanceof (P as any), Object.prototype.toString.call(p), String(p), p[Symbol.iterator]() === p, typeof p.next]); T("new", () => new (P as any)());
T("proto2", () => [Object.getPrototypeOf(P.prototype) === Object.getPrototypeOf((function* () { }).prototype), Object.getOwnPropertyNames(P).sort(), P.length, P.name, "hasOwn" in p]);
function* big() { let s = 0; for (let i = 0; i < 100000; i++) { const f = () => i; yield f(); s += f(); } return s; } { const g = big(); let r: any, n = 0; while (!(r = g.next()).done) n++; O("big", n, r.value); }
function* rec(n: number): any { if (n) { yield n; yield* rec(n - 1); } } T("rec", () => [...rec(100)].length);
function* sw(x: any): any { switch (x) { case 1: yield "one"; case 2: yield "two"; break; default: lab: for (; ;) { for (const q of [1, 2]) { yield q; if (q === 2) break lab; } } } try { throw yield "t"; } catch { yield "c"; } } T("sw", () => [[...sw(1)], [...sw(3)]]);
T("map", () => (new Map(function* (): any { yield [1, 2]; }())).get(1)); T("spread", () => Math.max(...function* () { yield 1; yield 5; }())); T("from", () => Array.from(a(1)).length);
T("help", () => (function* () { yield 1; yield 2; yield 3; }() as any).map((x: number) => x * 2).take(2).toArray());
}
main();
`;
const expected = `
start
n {"value":1,"done":false}
got R
n {"value":2,"done":false}
caught E
t {"value":"c","done":false}
fin
n {"value":"f","done":false}
fin2
n {"value":9,"done":true}
n {"done":true}
t threw late
r {"value":4,"done":true}
start
got none
fin
r {"value":"f","done":false}
fin2
n {"value":5,"done":true}
n {"done":true}
r0 {"value":5,"done":true}
n {"done":true}
t0 threw x
n {"done":true}
default throws threw D
TypeError Generator is already running
running {"value":1,"done":false}
over {"value":7,"done":true}
over2 {"value":2,"done":false}
over2 {"value":7,"done":true}
brk [1,"x1",2,"x2"]
brk r {"value":"R","done":true}
closures [0,"p","q",1,2,"p","q"] [0,"p0","q0",1,2,"p2","q2"]
closures return {"value":"X","done":true}
after {"done":true}
closed 0
ct {"value":"f0","done":false}
ct {"value":"X","done":true}
in u
d {"value":0,"done":false,"extra":1}
in A
d {"value":1,"done":false,"extra":1}
ret B
d {"value":"rv","done":true}
in u
ret 
del TypeError
no throw {"done":true}
start
got none
q 
fin
fin2
result 9
del gen [1,2,"f"]
result 
del str ["h","é","y"]
start
got none
caught into
thr in {"value":"c","done":false}
fin
r in {"value":"f","done":false}
fin2
result out
r in {"done":true}
start
x 1
close [1]
d3 {"value":"dflt","done":false}
d4 {"value":[1,2,{"a":1,"b":3}],"done":true}
exprs ["1-2",{"3":4,"sp":1},7,9,10,12]
class [0,1,0,true,"K",0,1,0,true]
obj [1,3]
proto ["hi",true,"[object Generator]","[object Generator]",true,"function"]
new threw P is not a constructor
proto2 [true,["length","name","prototype"],0,"P",false]
big 100000 4999950000
rec 100
sw [["one","two","t","c"],[1,2,"t","c"]]
map 2
spread 5
start
got none
q 
fin
fin2
from 3
help [2,4]
`.trim();

describe("generators", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`behave as in Node${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
