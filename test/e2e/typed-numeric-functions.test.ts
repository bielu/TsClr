import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The float64-only variant is for arithmetic and comparisons; everything else used to leave a JSValue where a float64 was read
const source = `
function neg(a: number): number { return -a; } console.log(neg(4));
function inv(a: number): number { return ~a; } console.log(inv(4));
function le(a: number, b: number): number { return a <= b ? 1 : 0; } function ge(a: number, b: number): number { if (a >= b) return 1; return 0; } console.log(le(NaN, 1), ge(NaN, 1), le(1, 1), ge(1, 2)); const n: number = NaN; console.log(n <= 1, n >= 1, !(n < 1));
function cmp(a: number, b: number): number { return +(a < b); } console.log(cmp(1, 2)); function plus(a: number): number { return +a; } console.log(plus(2));
let k = 10; function add(a: number): number { return a + k; } console.log(add(1)); function sh(a: number, n: number): number { const r = a >>> n; return r % 7; } console.log(sh(-1, 3));
function z(a: number): number { return !a ? 1 : 2; } console.log(z(0), z(3)); function tr(a: number): number { return a ? 1 : 2; } console.log(tr(0), tr(3), tr(NaN)); function cv(a: number): number { if (a) return 1; return 0; } console.log(cv(NaN), cv(2));
function t1(a: number, b: number): number { let s = 0; for (let i = 0; i < 4; i++) { s = -s + (a | i) - ~b; } return s; } console.log(t1(1, 2));
function t2(a: number): number { const m = (a & 255) + 1; return m * 2; } console.log(t2(513));
function t3(a: number): number { let i = a; while (i <= 10) i += 3; return i; } console.log(t3(1), t3(NaN));
function t4(a: number): number { if (a > 1) { return t4(a - 1) * a; } else { return 1; } } console.log(t4(5), (t4 as any)("3"), (t4 as any)());
function t5(a: number): number { const b = a + 1, c = b * 2; return c ** 2; } console.log(t5(2));
function t6(a: number, b: number): boolean { return a <= b; } console.log(t6(NaN, 1), t6(1, 1), t6(2, 1));
function text(n: number): string { return "x" + (n | 1); } console.log(text(4));
`;
const expected = `
-4
-5
0 0 1 0
false false true
1
2
11
3
1 2
2 1 2
0 1
0
4
13 NaN
120 6 1
36
false true false
x5
`.trim();

describe("a function of typed numbers", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`computes what JavaScript does${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
