import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// minified code (web-streams-polyfill) reuses one-letter names, and pipeThrough hung
const source = `
(function () { function n() { return "outer n"; } function t() { return "outer t"; } const k = "go", k2 = "go2"; const lt = (x: any) => x._q.shift(); let log: any[] = []; const e1 = { c(x: any) { log.push(typeof x === "function" ? x() : x); } };
  class A { _q = [1, 2, 3]; st = "S"; [k](e: any) { let t = this.st; if (this._q.length > 0) { let n = lt(this); this._q.length === 9 ? (0, log.push(t)) : log.push(t), e.c(n); } else log.push(t), log.push(n()); } go2(e: any) { let t = this.st; if (this._q.length > 0) { let n = lt(this); e.c(n); } else n(); e.c(t); } u() { return n() + t(); } }
  const a: any = new A(); a.go(e1); a.go2(e1); console.log(log.join(), a.u()); log = []; a.go(e1); a.go(e1); console.log(log.join()); })();
`;
const expected = `
S,1,2,S outer nouter t
S,3,S,outer n
`.trim();

describe("a method's own variable", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`shadows a function of the function around the class${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
