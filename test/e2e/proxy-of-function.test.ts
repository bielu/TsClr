import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// It was a plain object, so calling it threw 'is not a function'. The ownKeys trap was not used either.
const source = `
const p: any = new Proxy((() => {}) as any, { get: (_: any, k: any) => k === "z" ? 1 : p, apply: (_t: any, _s: any, a: any[]) => a.length ? a.length : p });
console.log(p(1, 2), p.x.y(1), p.z, typeof p); p().a.b().c(); 
const q: any = new Proxy(class A { v = 1 }, {}); console.log(new q().v);
const r: any = new Proxy(function (this: any, a: number) { return a + 1; }, {}); console.log(r(1), r.call(null, 2), r.length);
const c: any = new Proxy(class B {}, { construct: (_t: any, a: any[]) => ({ n: a.length }) }); console.log(new c(1, 2).n);
const px: any = new Proxy({ a: 1, b: 2 }, { ownKeys: () => ["a", "b"], get: (t2: any, k) => t2[k] * 10 }); console.log(Object.keys(px).join(), px.b, JSON.stringify({ ...px }), px instanceof Object);
class Z { static s = 4; m() { return 5; } } const pz: any = new Proxy(Z, {}); class Y extends pz { } const y: any = new Y(); console.log(pz.s, y.m(), y instanceof Z, new pz() instanceof pz, typeof pz, Object.keys(pz).join());
`;
const expected = `
2 1 1 function
1
2 3 1
2
a,b 20 {"a":10,"b":20} true
4 5 true true function s
`.trim();

describe("a Proxy of a function or class", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`can be called, constructed and extended${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
