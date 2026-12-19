import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The object is only built for a function that can read it
const source = `
function a1(x?: any, y = arguments.length) { return y; } console.log(a1(1), (a1 as any)(1, undefined, 3));
function a2(..._r: any[]) { const f = () => arguments.length; return f(); } console.log(a2(1, 2, 3));
function a3(..._r: any[]) { const f = () => { const g = () => Array.from(arguments).join("-"); return g(); }; return f(); } console.log(a3(1, 2));
function a4(..._r: any[]) { function inner(..._q: any[]) { return arguments.length; } return inner(1, 2) + ":" + arguments.length; } console.log(a4(1, 2, 3));
function a5(..._r: any[]) { class C { [\`k\${arguments.length}\`] = 1; } return Object.keys(new C()).join(); } console.log(a5(1, 2));
const o: any = { m(..._a: any[]) { return arguments[1]; }, async n(..._a: any[]) { await 0; return arguments.length; }, *g(..._a: any[]) { yield arguments[0]; } };
console.log(o.m(1, 2), [...o.g(7)].join()); o.n(1, 2, 3).then((v: any) => console.log(v));
class K { a: any; constructor(..._x: any[]) { this.a = (() => arguments.length)(); } m(..._x: any[]) { const { z = arguments.length } = {} as any; return z; } }
console.log(new K(1, 2).a, new K().m(1, 2, 3));
function a6(..._r: any[]) { try { return (arguments as any).callee; } catch (e: any) { return e.name; } } console.log(a6(1));
function a7(..._r: any[]) { let s = 0; for (const v of arguments as any) s += v; return s + typeof arguments; } console.log(a7(1, 2));
console.log((function (..._a: any[]) { return [].slice.call(arguments, 1).join(); })(1, 2, 3), (function () { return typeof arguments; })());
`;
const expected = `
1 3
3
1-2
2:3
k2
2 7
2 3
TypeError
3object
2,3 object
3
`.trim();

describe("arguments", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`is there for default values, arrow functions and classes inside${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
