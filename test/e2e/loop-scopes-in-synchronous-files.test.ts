import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// such a file was not rewritten, so closures made in a loop all saw the last value
const source = `
const x = "top"; function f() { const x = "own"; const r: any[] = []; for (const x of [1, 2]) r.push(x); r.push(x); for (let x in { k: 1 }) r.push(x); r.push(x); for (let x = 0; x < 1; x++) r.push(x); r.push(x); for (const [x, y] of [[3, 4]]) r.push(x, y); r.push(x); for (const { x } of [{ x: 5 }]) { const x2 = x; r.push(x2); } r.push(x); try { throw 6; } catch (x) { r.push(x); } r.push(x); const fs: any[] = []; for (const x of [7, 8]) fs.push(() => x); r.push(...fs.map((f) => f()), x); return r.join(); } console.log(f());
function g(x: any) { for (const x of ["a"]) console.log(x); for (x of ["z"]); return x; } console.log(g("p")); for (const x of [9]) console.log(x); console.log(x);
const ws: any[] = []; let i = 0; while (i < 3) { const j = i++; ws.push(() => j); } for (let k = 0; k < 3; k++) { if (k === 1) continue; ws.push(() => k); } outer: for (const a of [1, 2, 3]) { for (const b of [1, 2]) { if (b === 2) continue outer; if (a === 3) break outer; ws.push(() => a * 10 + b); } } console.log(ws.map((w) => w()).join()); function early() { for (const x of [1, 2, 3]) { const q = () => x; if (q() === 2) return q; } } console.log(early()!()); for (const key in { p: 1, q: 2 }) ws.push(() => key); console.log(ws.slice(-2).map((w) => w()).join()); class T { v = 1; m() { const r: any[] = []; for (const z of [1, 2]) r.push(() => this.v + z + arguments.length); return r.map((f) => f()).join(); } } console.log((new T().m as any).call({ v: 5 }, 0, 0));
function tg(p: any) { let a: any, b: any; const o: any = {}; for (p of [1, 2]); for (a of [3, 4]) if (a === 3) break; for ([a, b] of [[5, 6]]); for (o.z of [7]); for ({ a: o.q } of [{ a: 8 }]); return [p, a, b, o.z, o.q].join(); } console.log(tg(0)); let top0: any; for (top0 of [1, 5]) ; console.log(top0);
`;
const expected = `
1,2,own,k,own,0,own,3,4,own,5,own,6,own,7,8,own
a
z
9
top
0,1,2,0,2,11,21
2
p,q
8,9
2,5,6,7,8
5
`.trim();

describe("loops in a file without async functions", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`give each iteration its own variables and keep them apart from others of the same name${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
