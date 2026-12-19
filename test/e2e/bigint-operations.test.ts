import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// x++, BigUint64Array, Number(x) and toString(16) went through a double or were missing; LangGraph hashes ids with them (XXH3).
const source = `
const n = (x: any) => BigInt(x);
const m64 = (n(1) << n(64)) - n(1);
const log = (f: () => any) => { try { const v = f(); console.log(typeof v, String(v)); } catch (e: any) { console.log("ERR", e.name, e.message); } };
log(() => n("0x9E3779B185EBCA87")); log(() => m64); log(() => n(5) & n(3)); log(() => n(5) | n(3)); log(() => n(5) ^ n(3)); log(() => ~n(5)); log(() => -n(5));
log(() => n(7) / n(2)); log(() => n(7) % n(2)); log(() => n(2) ** n(70)); log(() => n(7) >> n(1)); log(() => n(-7) >> n(1));
log(() => { let a = n(5); a += n(1); a *= n(3); a ^= n(1); a &= n(0xff); a |= n(256); a -= n(1); a <<= n(2); a >>= n(1); a /= n(3); a %= n(50); a **= n(2); return a; });
log(() => { let a = n(5); a++; ++a; a--; return a; });
log(() => { const a = new BigUint64Array([n("0xC2B2AE3D"), m64]); a[0] += n(1); a[1] += n(5); a[0 ^ 1] ^= n(3); return a[0] + "," + a[1] + "," + a.length + "," + a.slice(1)[0]; });
log(() => { const d = new DataView(new ArrayBuffer(16)); d.setBigUint64(0, n("0x0102030405060708"), true); return d.getBigUint64(0, false).toString(16) + d.getUint8(0) + "," + d.getUint32(4, true); });
log(() => n(255).toString(16).padStart(6, "0")); log(() => n(3) >= 0 && n(3) > 2 && 2 < n(3) && n(3) <= 3); log(() => (n(3) as any) == 3); log(() => (n(3) as any) === 3); log(() => Number(n(12))); log(() => n(0) ? 1 : 2);
log(() => (n(1) as any) + 1); log(() => +(n(1) as any)); log(() => n(1) + ("a" as any)); log(() => n(12345678).toLocaleString());
log(() => { let i = n(3), c = 0; while (i >= 0) { c++; i -= n(1); } return c; });
log(() => (n(100) ^ n(1) >> n(1)) & m64); log(() => n(1) < n(2)); log(() => [n(3), n(1)].sort().join());
log(() => { let h: any = m64; h ^= h >> n(37); h *= n("0x165667919E3779F9"); h &= m64; h ^= h >> n(32); return h; });
let s: any = "5"; const old = s++; console.log(typeof old, old, s); const arr: any[] = ["1"]; console.log(arr[0]++, ++arr[0], arr[0]--, arr[0]); const u: any = { v: "9" }; console.log(typeof u.v++, u.v, --u.v); let nn: any; console.log(nn++, nn);
console.log((255).toString(16), (-7).toString(2), (0.5).toString(2), (0.1).toString(3), (3.75).toString(36), (1e21).toString(16), (123456789).toString(36), NaN.toString(2), (0).toString(16));
console.log(Number(5n), Number("0x1f"), new BigInt64Array([-1n, 2n]).join(), [...new BigUint64Array([3n]).map((x) => x * 2n)].join(), new Uint8Array([300, -1, 2]).join(), new Uint8Array([1, 2]).includes(2), BigInt.name, (5n).constructor === BigInt);
`;
const expected = `
bigint 11400714785074694791
bigint 18446744073709551615
bigint 1
bigint 7
bigint 6
bigint -6
bigint -5
bigint 3
bigint 1
bigint 1180591620717411303424
bigint 3
bigint -4
bigint 1024
bigint 6
string 3266489918,7,2,7
string 8070605040302018,16909060
string 0000ff
boolean true
boolean true
boolean false
number 12
number 2
ERR TypeError Cannot mix BigInt and other types, use explicit conversions
ERR TypeError Cannot convert a BigInt value to a number
string 1a
string 12,345,678
number 4
bigint 100
boolean true
string 1,3
bigint 8290638938244006960
number 5 6
1 3 3 2
number 10 9
NaN NaN
ff -111 0.1 0.0022002200220022002200220022002201 3.r 3635c9adc5dea00000 21i3v9 NaN 0
5 31 -1,2 6 44,255,2 true BigInt true
`.trim();

describe("BigInt", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`increments, converts, prints in a radix and is stored in 64-bit arrays as in Node${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
