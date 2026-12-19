import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// they always assigned, and evaluated the object twice
const source = `
let sets = 0, gets = 0, objs = 0, keys = 0; const o: any = { _v: 1, get v() { gets++; return this._v; }, set v(x) { sets++; this._v = x; } }; const ob = () => { objs++; return o; }; const k = () => { keys++; return "v"; };
ob().v ||= 5; ob()[k()] ??= 6; ob().v &&= 7; ob()[k()] &&= 0; ob()[k()] ||= 8; console.log(o._v, sets, gets, objs, keys); const c = 3; let z: any = null; z ??= () => 1; console.log(z.name, (c as any) || 1); let n: any = 0; console.log(n ||= 4, n &&= 5, n ??= 6, n); const fz: any = Object.freeze({ a: 1 }); fz.a ??= 2; fz.a ||= 3; console.log(fz.a);
class S { x: any = null; #y: any; m() { this.#y ??= 9; this.x ||= { w: 1 }; (this.x.w as any) &&= 2; return this.#y + this.x.w; } } console.log(new S().m()); const f = () => { let q: any; const g = () => { q ??= []; q.push(1); return q.length; }; g(); return g() + q.length; }; console.log(f());
`;
const expected = `
8 3 5 5 3
z 3
4 5 5 5
1
11
4
`.trim();

describe("??=, ||= and &&=", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`evaluate the object and key once and assign only when needed${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
