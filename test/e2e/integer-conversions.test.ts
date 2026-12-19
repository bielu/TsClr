import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Typed arrays, DataView and the bitwise operators use ToInt32, which wraps; a .NET cast saturates
const source = `
const u = new Uint32Array([-5, 4294967296 + 7, NaN, 3.9]);
console.log(u.join(), new Int8Array([200, -129, 1e10]).join(), new Uint8Array([-1, 3e9 + 1, 256]).join(), new Uint16Array([-1, 70000]).join(), new Int32Array([3e9]).join(), new Uint8ClampedArray([1.5, 2.5, -3, 400, NaN]).join()); const dv = new DataView(new ArrayBuffer(8)); dv.setUint32(0, -2); dv.setInt16(4, 40000); dv.setUint8(6, 511); dv.setInt8(7, 200); console.log(dv.getUint32(0), dv.getInt16(4), dv.getUint8(6), dv.getInt8(7));
let x: number = 3e9; const y: number = 2 ** 32 + 5;
console.log(x | 0, x >> 1, x >>> 0, y | 0, ~x, x ^ 1, x & -1, x << 1, (-x) | 0, NaN | 0, (1e20) | 0, x >>> 1, 1 << 33);
function h(a: number, b: number): number { return ((a << 5) - a + b) | 0; } let q = 0; for (const c of "hello world, a long string") q = h(q, c.charCodeAt(0)); console.log(q);
let acc = 0x811c9dc5; for (let i = 0; i < 20; i++) { acc ^= i; acc = Math.imul(acc, 0x01000193); acc >>>= 0; } console.log(acc);
x |= 0; console.log(x); let z = 4e9; z >>>= 1; console.log(z); z = 5e9; z <<= 2; console.log(z);
`;
const expected = `
4294967291,7,0,3 -56,127,0 255,1,0 65535,4464 -1294967296 2,2,0,255,0
4294967294 -25536 255 -56
-1294967296 -647483648 3000000000 5 1294967295 -1294967295 -1294967296 1705032704 1294967296 0 1661992960 1500000000 2
-1695001410
2017146113
-1294967296
2000000000
-1474836480
`.trim();

describe("numbers to integers", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`wrap modulo 2^32${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
