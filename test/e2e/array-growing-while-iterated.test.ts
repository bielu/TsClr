import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Iterators of an array are live; the callbacks of forEach and the like use the length at the start
const source = `
const c = [1]; let out: any[] = []; for (const x of c) { out.push(x); if (x < 4) c.push(x + 1); } console.log(out.join());
const it: any = c[Symbol.iterator](); it.next(); c.push(9); console.log([...it].join()); const s = [1, 2, 3]; out = []; for (const x of s) { out.push(x); s.pop(); } console.log(out.join());
const e: any[] = []; const q = [1]; for (const [i, v] of q.entries()) { e.push(i + ":" + v); if (v < 3) q.push(v + 1); } console.log(e.join()); const m = [1]; m.forEach((v) => { if (v < 5) m.push(v + 1); }); console.log(m.join());
`;
const expected = `
1,2,3,4
2,3,4,9
1,2
0:1,1:2,2:3
1,2
`.trim();

describe("an array that changes while it is iterated", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`for-of sees the change, forEach the length it started with${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
