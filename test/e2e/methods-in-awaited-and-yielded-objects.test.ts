import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// regenerator copies the nodes it moves, so a body put back on the original node only was lost
const source = `
async function n1() { return await (async () => { const o = { a(x: number) { const k = x; return { b(y: number) { const q = k + y; return q; } }; } }; await 0; return o.a(1).b(2); })(); }
function* g() { const r: any = yield { m(x: number) { const t = x * 2; return t; } }; yield r.m(4); const s = [yield 1, { z() { const w = 9; return w; } }] as any; yield s[1].z(); }
const it: any = g(); const o1 = it.next().value; console.log(o1.m(3), it.next(o1).value); it.next(); console.log(it.next().value); async function f2(x: { m(): number } = { m() { const v = 3; return v; } }) { await 0; return x.m(); }
n1().then((v) => { console.log(v); return f2(); }).then((v) => console.log(v));
`;
const expected = `
6 8
9
3
3
`.trim();

describe("an object with methods that is awaited or yielded", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`keeps the bodies of its methods${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
