import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The expected output is what Node prints
describe("number values", () => {
  for (const lowerAsync of [false, true]) {
    it("behave as in Node at the edges" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
const show = (...v: any[]) => console.log(v.map((x) => Object.is(x, -0) ? "-0" : typeof x === "bigint" ? x + "n" : String(x)).join(" "));
const bits = new BigUint64Array(1), float = new Float64Array(bits.buffer);
for (const b of [0xFFFFFFFFFFFFFFFFn, 0xFFFFFFFFFFFFFFF8n, 0xFFF8000000000000n, 0x7FF8000000000001n, 0xFFFFFFFFFFFFFEFDn, 0x7FF0000000000000n, 0xFFF0000000000000n, 0x8000000000000000n, 1n]) { bits[0] = b; const x: any = float[0]; show(typeof x, x, x === x, x == null, !x, x + 1, [x].includes(NaN), new Set([x, NaN]).size); }
const z: any = -0, n: any = NaN, u: any = undefined, nul: any = null, t: any = true, s: any = "3", o: any = { valueOf: () => 4 };
show(z, 0 * -1, z + 0, z - 0, -z, 1 / z, z === 0, Object.is(z, 0), new Map([[z, 1]]).get(0), [z].indexOf(0), JSON.stringify([z, n, 1e21, 5e-324, 1.5]));
for (const a of [1, u, nul, t, s, o, n]) for (const b of [2, u, nul, false, "x", o]) show(a + b, a - b, a * b, a / b, a % b, a & b, a | b, a ^ b, a << b, a >> b, a >>> b, a < b, a > b, a <= b, a >= b, a == b, a === b, a != b, a !== b);
show(2 ** 31 | 0, 2 ** 32 + 5 | 0, -(2 ** 31) - 1 | 0, 2 ** 53 | 0, 1e20 | 0, 2 ** 63 | 0, -(2 ** 63) | 0, 2 ** 64 + 2 ** 12 | 0, 1e300 | 0, Infinity | 0, -1 >>> 0, 1 << 33, -5 >> 33, ~5.9, ~~-5.9);
for (const f of [() => (1n as any) + 1, () => (1n as any) & 1, () => 1 < (2n as any), () => (3n as any) >= 3, () => -(5n as any), () => (5n as any) * 2n, () => (2n as any) == 2, () => +(Symbol() as any), () => (Symbol() as any) + 1]) { try { show(f()); } catch (e: any) { show(e.constructor.name); } }
let i: any = 5; show(i++, ++i, i--, --i, i += "a", i = "7", i++, i, i -= 1); let m: any = u; show(m++, m);
const a: any = [1, 2, 3]; show(a[0], a["1"], a[1.5], a[-1], a[3], a[NaN], a.length, "abc".length, "abc"[1], a[a.length - 1], (5 as any).length, ({ length: 7 }).length); a[-0] = 9; show(a[0], a.length); a.length = 1; show(a.length, a[1], 1 in a); try { u.length; } catch (e: any) { show(e.constructor.name); } try { u[0]; } catch (e: any) { show(e.constructor.name); }
show(t + t, t == 1, t === (1 as any), !t, +t, \`\${t}\`, [true, false].sort(), new Set([true, 1, "1", false, 0, null, undefined, NaN, NaN]).size, Number(false), String(true), t > false, JSON.stringify({ t, f: false }));
const d = (p: any = 1) => p; show(d(), d(u), d(nul), d(0), d(n), d(false));
show([1n, 2n].includes(2n), [1n].includes(1 as any), new Set([1n, 1n, 2n, 1]).size, new Map([[10n ** 20n, "big"]]).get(10n ** 20n));
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim()).toEqual(`number NaN false false true NaN true 1
number NaN false false true NaN true 1
number NaN false false true NaN true 1
number NaN false false true NaN true 1
number NaN false false true NaN true 1
number Infinity true false false Infinity false 2
number -Infinity true false false -Infinity false 2
number -0 true false true 1 false 2
number 5e-324 true false false 1 false 2
-0 -0 0 -0 0 -Infinity true false 1 0 [0,null,1e+21,5e-324,1.5]
3 -1 2 0.5 1 0 3 3 4 0 0 true false true false false false true true
NaN NaN NaN NaN NaN 0 1 1 1 1 1 false false false false false false true true
1 1 0 Infinity NaN 0 1 1 1 1 1 false true false true false false true true
1 1 0 Infinity NaN 0 1 1 1 1 1 false true false true false false true true
1x NaN NaN NaN NaN 0 1 1 1 1 1 false false false false false false true true
5 -3 4 0.25 1 0 5 5 16 0 0 true false true false false false true true
NaN NaN NaN NaN NaN 0 2 2 0 0 0 false false false false false false true true
NaN NaN NaN NaN NaN 0 0 0 0 0 0 false false false false true true false false
NaN NaN NaN NaN NaN 0 0 0 0 0 0 false false false false true false false true
NaN NaN NaN NaN NaN 0 0 0 0 0 0 false false false false false false true true
undefinedx NaN NaN NaN NaN 0 0 0 0 0 0 false false false false false false true true
NaN NaN NaN NaN NaN 0 4 4 0 0 0 false false false false false false true true
2 -2 0 0 0 0 2 2 0 0 0 true false true false false false true true
NaN NaN NaN NaN NaN 0 0 0 0 0 0 false false false false true false false true
0 0 0 NaN NaN 0 0 0 0 0 0 false false true true true true false false
0 0 0 NaN NaN 0 0 0 0 0 0 false false true true false false true true
nullx NaN NaN NaN NaN 0 0 0 0 0 0 false false false false false false true true
4 -4 0 0 0 0 4 4 0 0 0 true false true false false false true true
3 -1 2 0.5 1 0 3 3 4 0 0 true false true false false false true true
NaN NaN NaN NaN NaN 0 1 1 1 1 1 false false false false false false true true
1 1 0 Infinity NaN 0 1 1 1 1 1 false true false true false false true true
1 1 0 Infinity NaN 0 1 1 1 1 1 false true false true false false true true
truex NaN NaN NaN NaN 0 1 1 1 1 1 false false false false false false true true
5 -3 4 0.25 1 0 5 5 16 0 0 true false true false false false true true
32 1 6 1.5 1 2 3 1 12 0 0 false true false true false false true true
3undefined NaN NaN NaN NaN 0 3 3 3 3 3 false false false false false false true true
3null 3 0 Infinity NaN 0 3 3 3 3 3 false true false true false false true true
3false 3 0 Infinity NaN 0 3 3 3 3 3 false true false true false false true true
3x NaN NaN NaN NaN 0 3 3 3 3 3 true false true false false false true true
34 -1 12 0.75 3 0 7 7 48 0 0 true false true false false false true true
6 2 8 2 0 0 6 6 16 1 1 false true false true false false true true
NaN NaN NaN NaN NaN 0 4 4 4 4 4 false false false false false false true true
4 4 0 Infinity NaN 0 4 4 4 4 4 false true false true false false true true
4 4 0 Infinity NaN 0 4 4 4 4 4 false true false true false false true true
4x NaN NaN NaN NaN 0 4 4 4 4 4 false false false false false false true true
8 0 16 1 0 4 4 0 64 0 0 false false true true true true false false
NaN NaN NaN NaN NaN 0 2 2 0 0 0 false false false false false false true true
NaN NaN NaN NaN NaN 0 0 0 0 0 0 false false false false false false true true
NaN NaN NaN NaN NaN 0 0 0 0 0 0 false false false false false false true true
NaN NaN NaN NaN NaN 0 0 0 0 0 0 false false false false false false true true
NaNx NaN NaN NaN NaN 0 0 0 0 0 0 false false false false false false true true
NaN NaN NaN NaN NaN 0 4 4 0 0 0 false false false false false false true true
-2147483648 5 2147483647 0 1661992960 0 0 4096 0 0 4294967295 2 -3 -6 -5
TypeError
TypeError
true
true
-5n
10n
true
TypeError
TypeError
5 7 7 5 5a 7 7 8 7
NaN NaN
1 2 undefined undefined undefined undefined 3 3 b 3 undefined 7
9 3
1 undefined false
TypeError
TypeError
2 true false false 1 true false,true 8 0 true true {"t":true,"f":false}
1 1 null 0 NaN false
true false 3 big`);
    }, 120000);
  }
});
