import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// TypeScript calls any * any a number
const source = `
const n = (v: any): any => BigInt(v); const P: any = n("0x9E3779B1"), M: any = (1n << 64n) - 1n;
const rotl = (a: any, b: any) => ((a << b) & M) | (a >> (64n - b)); const mix = (a: any, b: any) => { const t = a * b; const u = t ^ (t >> 33n); return u & M; };
let acc: any = n(7); for (let i = 0; i < 5; i++) { acc = rotl(mix(acc + n(i), P), n(13)); } console.log(acc.toString(16), typeof (acc * P), String(acc * P));
function half(a: any, b: any) { const q = a / b; return q; } console.log(half(7, 2), String(half(7n, 2n)), typeof half(7n, 2n)); let k: any = 3n; k++; k *= k; console.log(String(k));
`;
const expected = `
67cb9c35c5b9b005 bigint 19853171042509782203364806773
3.5 3 bigint
16
`.trim();

describe("arithmetic on any", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`works for BigInts${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
