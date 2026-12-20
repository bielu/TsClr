import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Suspended by .NET (Async/AsyncGeneratorObject.cs)
const source = `
const L: string[] = []; const O = (...a: any[]) => { L.push(a.map(x => typeof x === "string" ? x : JSON.stringify(x) ?? "undefined").join(" ")); };
const ticks = async (n: number) => { for (let i = 0; i < n; i++) { await null; L.push("·"); } };
const W = (n: string, p: any) => p.then((v: any) => O(n, v), (e: any) => O(n, "threw", e?.message ?? e));
async function* a(x: any): any { O("start"); const r = yield x; O("got", r); try { O("q", yield Promise.resolve(2)); } catch (e: any) { O("caught", e.message ?? e); yield "c"; } finally { await null; O("fin"); yield "f"; } return Promise.resolve(9); }
const tests: Record<string, () => any> = {
  queue() { const g = a(1); for (const i of [1, 2, 3, 4, 5]) W("n" + i, g.next(i)); },
  throw() { const g = a(1); W("1", g.next()); W("2", g.next()); W("3", g.throw(new Error("T"))); W("4", g.next()); W("5", g.next()); W("6", g.throw(new Error("U"))); W("7", g.return(1)); },
  ret() { const g = a(1); W("1", g.next()); W("2", g.next()); W("3", g.return(Promise.resolve("R"))); W("4", g.next()); W("5", g.next()); },
  retRejected() { const g = a(1); W("1", g.next()); W("2", g.next()); W("3", g.return(Promise.reject(new Error("RR")))); W("4", g.next()); W("5", g.next()); },
  early() { const g = a(1); W("1", g.return(Promise.resolve("E"))); W("2", g.next()); const h = a(1); W("3", h.throw(new Error("H"))); W("4", h.next()); const i = a(1); W("5", i.return(Promise.reject(new Error("I")))); W("6", i.next()); },
  yieldRejected() { const g = (async function* () { try { yield Promise.reject(new Error("yr")); } catch (e: any) { O("in", e.message); } return Promise.reject(new Error("last")); })(); W("1", g.next()); W("2", g.next()); },
  retInTry() { const g = (async function* () { try { return Promise.reject(new Error("rt")); } catch (e: any) { yield "c " + e.message; } finally { await 0; O("f"); } })(); W("1", g.next()); W("2", g.next()); },
  delSync() { const g = (async function* (): any { O("res", yield* [Promise.resolve(1), 2] as any); })(); W("1", g.next()); W("2", g.next()); W("3", g.next()); },
  delAsync() { const g = (async function* (): any { O("res", yield* a(1)); return "z"; })(); for (const i of [1, 2, 3, 4, 5]) W("n" + i, g.next(i)); },
  delReturn() { const g = (async function* (): any { try { yield* a(1); } finally { O("outer"); } })(); W("1", g.next()); W("2", g.next()); W("3", g.return(Promise.resolve("D"))); W("4", g.next()); W("5", g.next()); },
  delThrow() { const g = (async function* (): any { yield* a(1); })(); W("1", g.next()); W("2", g.next()); W("3", g.throw(new Error("DT"))); W("4", g.next()); },
  delNoReturn() { const it = { [Symbol.asyncIterator]() { return { async next(v: any) { O("next", v); return { value: 1, done: false }; } }; } }; const g = (async function* (): any { try { yield* it as any; } catch (e: any) { O(e.constructor.name, e.message); } finally { O("o"); } })(); W("1", g.next()); W("2", g.return("Q")); const h = (async function* (): any { try { yield* it as any; } catch (e: any) { O(e.constructor.name); } })(); W("3", h.next()); W("4", h.throw(new Error("x"))); },
  async forAwait() { async function* src() { try { yield 1; yield 2; yield 3; } finally { O("closed"); await null; O("closed2"); } } for await (const x of src()) { O("x", x); if (x === 2) break; } try { for await (const x of src()) { throw new Error("body" + x); } } catch (e: any) { O(e.message); } for await (const x of [1, Promise.resolve(2)] as any) O(x); },
  async pipe() { async function* s() { for (let i = 0; i < 3; i++) yield i; } async function* m(it: any) { for await (const x of it) { const f = () => x * 2; yield f(); await 0; if (f() === 2) continue; yield "e" + f(); } } const r = []; for await (const x of m(m(s()))) r.push(x); O(r); },
  async pipeReturn() { async function* s() { try { for (let i = 0; i < 3; i++) yield i; } finally { O("s closed"); } } async function* m(it: any) { for await (const x of it) { const f = () => x; yield f(); } } const g = m(s()); O(await g.next()); O(await g.return("G" as any)); O(await g.next()); },
  async closures() { const fs: any[] = []; async function* c() { for (let i = 0; i < 3; i++) { fs.push(() => i); try { yield i; } finally { await 0; O("f" + i); } } } const g = c(); O(await g.next(), await g.next(), await g.return(5 as any), await g.next(), fs.map(f => f())); },
  async proto() { async function* P() { } const p: any = P(); O(p instanceof (P as any), Object.prototype.toString.call(p), p[Symbol.asyncIterator]() === p, await p.next()); await p.next.call({}).catch((e: any) => O(e.constructor.name)); try { new (P as any)(); } catch (e: any) { O(e.message); } try { (async function* ({ z }: any) { } as any)(); } catch (e: any) { O("sync", e.constructor.name); } },
  async thenable() { const g = (async function* (): any { yield { then(r: any) { r("th"); } }; })(); O(await g.next()); },
  async busy() { async function* s(d: number): any { if (d) yield* s(d - 1); yield d; } const r = []; for await (const x of s(5)) r.push(x); O(r); let n = 0; async function* b() { for (let i = 0; i < 20000; i++) { const f = () => i; yield f(); } } for await (const x of b()) n += x; O(n); },
};
(async () => { for (const [n, f] of Object.entries(tests)) { const p = f(); await ticks(40); await p; console.log("# " + n + "\\n" + L.splice(0).join("\\n").replace(/(\\n·)+$/, "")); } })();
`;
const expected = `
# queue
start
got 2
·
n1 {"value":1,"done":false}
q 3
·
n2 {"value":2,"done":false}
fin
·
·
n3 {"value":"f","done":false}
·
n4 {"value":9,"done":true}
n5 {"done":true}
# throw
start
got undefined
·
1 {"value":1,"done":false}
caught T
·
2 {"value":2,"done":false}
·
3 {"value":"c","done":false}
fin
·
·
4 {"value":"f","done":false}
·
5 {"value":9,"done":true}
6 threw U
·
7 {"value":1,"done":true}
# ret
start
got undefined
·
1 {"value":1,"done":false}
·
2 {"value":2,"done":false}
·
fin
·
·
3 {"value":"f","done":false}
4 {"value":"R","done":true}
5 {"done":true}
# retRejected
start
got undefined
·
1 {"value":1,"done":false}
·
2 {"value":2,"done":false}
caught RR
·
·
3 {"value":"c","done":false}
fin
·
·
4 {"value":"f","done":false}
·
5 {"value":9,"done":true}
# early
3 threw H
4 {"done":true}
·
1 {"value":"E","done":true}
2 {"done":true}
5 threw I
6 {"done":true}
# yieldRejected
in yr
·
·
1 threw last
2 {"done":true}
# retInTry
·
·
1 {"value":"c rt","done":false}
f
·
2 {"done":true}
# delSync
·
·
1 {"value":1,"done":false}
·
·
2 {"value":2,"done":false}
·
res undefined
·
3 {"done":true}
# delAsync
start
·
got 2
·
n1 {"value":1,"done":false}
·
q 3
·
n2 {"value":2,"done":false}
fin
·
·
·
n3 {"value":"f","done":false}
·
res 9
·
·
n4 {"value":"z","done":true}
n5 {"done":true}
# delReturn
start
·
got undefined
·
1 {"value":1,"done":false}
·
·
2 {"value":2,"done":false}
·
·
fin
·
·
·
3 {"value":"f","done":false}
outer
·
4 {"done":true}
5 {"done":true}
# delThrow
start
·
got undefined
·
1 {"value":1,"done":false}
·
caught DT
·
2 {"value":2,"done":false}
·
·
3 {"value":"c","done":false}
fin
·
·
·
4 {"value":"f","done":false}
# delNoReturn
next undefined
next undefined
TypeError
·
1 {"value":1,"done":false}
3 {"value":1,"done":false}
4 {"done":true}
·
o
·
2 {"value":"Q","done":true}
# forAwait
·
x 1
·
·
x 2
·
closed
·
closed2
·
·
·
·
closed
·
closed2
·
body1
·
·
1
·
·
2
# pipe
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
[0,"e0",null,"eNaN",4,"e4",8,"e8",null,"eNaN"]
# pipeReturn
·
·
·
{"value":0,"done":false}
·
·
s closed
·
·
{"value":"G","done":true}
·
{"done":true}
# closures
·
·
f0
·
·
·
·
f1
·
·
{"value":0,"done":false} {"value":1,"done":false} {"value":5,"done":true} {"done":true} [0,1]
# proto
true [object AsyncGenerator] true {"done":true}
·
TypeError
·
P is not a constructor
sync TypeError
# thenable
·
·
{"value":"th","done":false}
# busy
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
·
[0,1,2,3,4,5]
·
·
·
·
·
·
·
·
199990000
`.trim();

describe("async generators", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`behave as in Node, tick by tick${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
