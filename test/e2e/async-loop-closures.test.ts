import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The body of such a loop is a function of its own, and waiting for it must not show in the order of microtasks
const source = `
const order: string[] = [];
const ticks = (n: number) => { let q = Promise.resolve(); for (let i = 0; i < n; i++) q = q.then(() => { order.push("t" + i); }); return q; };
async function closures(fs: any[]) { for (let i = 0; i < 3; i++) { await null; fs.push(() => i); order.push("a" + i); } return "a"; }
async function noAwait(fs: any[]) { for (let i = 0; i < 3; i++) fs.push(() => i); order.push("b"); return "b"; }
async function jumps(fs: any[]) { outer: for (const x of [1, 2, 3, 4]) { for (const y of [1, 2]) { fs.push(() => x * y); if (x === 2) continue outer; await null; order.push("c" + x + y); if (x === 3) return Promise.resolve("c" + fs.length); } } }
async function throws(fs: any[]) { try { for (const x of [1, 2]) { fs.push(() => x); await null; if (x === 2) throw new Error("d" + x); order.push("d" + x); } } catch (e: any) { order.push("caught " + e.message); return "d"; } }
async function sometimes(fs: any[]) { for (let i = 0; i < 4; i++) { fs.push(() => i); if (i % 2) await null; order.push("e" + i); } return "e"; }
async function main() { for (const f of [closures, noAwait, jumps, throws, sometimes]) { const fs: any[] = []; f(fs).then(v => order.push("= " + v)); await ticks(10); console.log(order.splice(0).join(" "), "|", fs.map(g => g()).join()); } }
main();
`;
const expected = `
a0 t0 a1 t1 a2 t2 = a t3 t4 t5 t6 t7 t8 t9 | 0,1,2
b = b t0 t1 t2 t3 t4 t5 t6 t7 t8 t9 | 0,1,2
c11 t0 c12 t1 c31 t2 t3 t4 = c4 t5 t6 t7 t8 t9 | 1,2,2,3
d1 t0 caught d2 t1 = d t2 t3 t4 t5 t6 t7 t8 t9 | 1,2
e0 e1 e2 t0 e3 t1 = e t2 t3 t4 t5 t6 t7 t8 t9 | 0,1,2,3
`.trim();

describe("a loop with closures in an async function", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`takes no tick that Node does not${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
