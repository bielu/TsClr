import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Elements are read from the buffer; any other number is not a property. Function prototypes are made when first read.
const source = `
const u: any = new Uint8Array(4); u[0] = 300; u["1"] = 7; u[9] = 1; u[-1] = 5; u[1.5] = 2; u.foo = "x";
console.log(u[0], u["1"], u[9], 9 in u, 0 in u, "3" in u, "4" in u, Object.keys(u).join(), JSON.stringify(u), u.length, u.foo);
for (let i = 0; i < u.length; i++) u[i] += i; console.log(Array.from(u).join(), [...u].length, Object.entries(u).join("|")); const ks = []; for (const k in u) ks.push(k); console.log(ks.join());
console.log(u.buffer === u.buffer, u.buffer.byteLength, JSON.stringify(Object.getOwnPropertyDescriptor(u, "1")), Object.prototype.hasOwnProperty.call(u, 2), Reflect.set(u, "2", 9), u[2], Reflect.get(u, 2));
const f = new Float64Array([1.5, 2]); f[0] += 1; f[1]++; console.log(f.join(), JSON.stringify({ ...f })); const b: any = new BigInt64Array(1); b[0] = 5n; console.log(String(b[0]));
try { b[0] = 1; } catch (e: any) { console.log(e.name); } const view = new Uint32Array(u.buffer); view[0] = 1; console.log(u.join()); const s2 = u.subarray(1, 3); s2[0] = 99; console.log(u.join(), s2.length);
function Fn(this: any) {} console.log(Fn.prototype.constructor === Fn, Object.keys(Fn).length, Object.getOwnPropertyNames(Fn).includes("prototype"), new (Fn as any)() instanceof Fn, "prototype" in (() => 1)); (Fn as any).prototype = { z: 1 }; console.log(new (Fn as any)().z, Object.getOwnPropertyDescriptor(Fn, "prototype")!.writable);
const o: any = {}; for (let i = 0; i < 12; i++) o["k" + i] = i; delete o.k3; delete o.k11; o.k3 = "again"; o[5] = 1; o["2"] = 2; console.log(Object.keys(o).join(), o.k9, o.k11, "k3" in o); const p: any = { a: 1, b: 2, c: 3 }; delete p.b; p.b = 4; console.log(JSON.stringify(p));
`;
const expected = `
44 7 undefined false true true false 0,1,2,3,foo {"0":44,"1":7,"2":0,"3":0,"foo":"x"} 4 x
44,8,2,3 4 0,44|1,8|2,2|3,3|foo,x
0,1,2,3,foo
true 4 {"value":8,"writable":true,"enumerable":true,"configurable":true} true true 9 9
2.5,3 {"0":2.5,"1":3}
5
TypeError
1,0,0,0
1,99,0,0 2
true 0 true true false
1 true
2,5,k0,k1,k2,k4,k5,k6,k7,k8,k9,k10,k3 9 undefined true
{"a":1,"c":3,"b":4}
`.trim();

describe("a typed array", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`has the properties of its elements and no others${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
