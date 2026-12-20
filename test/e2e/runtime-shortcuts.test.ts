import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The runtime has short ways for what is usual: a property that is only a value, an array whose iterator nobody replaced, a name an
// object does not have, a function called without new. This is one program that goes past all of them, to what is not usual.
// What it should print is what Node prints.
describe("what the runtime does in a shorter way", () => {
  it("gives what the long way gives", async () => {
    const out = await compileAndRun(String.raw`
      const out = [];
      const log = (...values) => out.push(values.map(String).join(" "));
      const flags = (o, k) => { const d = Object.getOwnPropertyDescriptor(o, k); return [d.value, d.writable, d.enumerable, d.configurable, typeof d.get].join(); };

      // plain properties, and what happens once one is asked for its descriptor
      const plain = { a: 1, b: 2 };
      log(flags(plain, "a")); plain.a = 5; log(plain.a, flags(plain, "a"));
      const read = Object.getOwnPropertyDescriptor(plain, "b"); read.value = 9; log(plain.b);
      Object.defineProperty(plain, "b", { enumerable: false }); log(Object.keys(plain), flags(plain, "b")); plain.b = 3; log(plain.b, JSON.stringify(plain));
      Object.defineProperty(plain, "c", { get() { return this.a * 2; }, enumerable: true, configurable: true }); log(plain.c, { ...plain }.c, Object.entries(plain).join("|"), Object.values(plain));
      const copy = { ...plain, a: 7 }; plain.a = 1; log(copy.a, copy.c, flags(copy, "c"));
      const frozen = Object.freeze({ x: 1, y: 2 }); try { frozen.x = 2; } catch (e) { log(e.name); } log(frozen.x, flags(frozen, "y"), Object.isFrozen(frozen), Object.isFrozen({ x: 1 }));
      const thawed = { ...frozen }; thawed.x = 2; log(thawed.x, flags(thawed, "x"));
      const onto = Object.assign({ x: 0 }, frozen, null, "hi"); onto.x++; log(JSON.stringify(onto));
      delete copy.a; copy.a = 1; log(Object.keys(copy)); log(Object.keys({ b: 1, 2: 1, a: 1, 1: 1 }), Object.entries({ z: 1, 0: 2 }).join("|"));

      // a name that is missing, beside names that look like it
      const alike = {}; for (const k of ["ab", "ac", "bb", "a", ""]) alike[k] = k + "!"; log(alike.ad, alike["a" + "b"], alike["b" + "b"], alike[""], "ad" in alike, alike.hasOwnProperty("a" + "c"));
      const many = {}; for (let i = 0; i < 150; i++) many["k" + i] = i; let sum = 0; for (let i = 0; i < 160; i++) sum += many["k" + i] ?? 1000; log(sum, Object.keys(many).length); delete many.k3; log(many.k3, many.k4, many.k149);

      // setters and read-only properties on prototypes
      let seen = 0; const base = { set s(v) { seen = v; } }; const child = Object.create(base); child.s = 4; log(seen, Object.keys(child).length);
      const locked = Object.create(Object.freeze({ r: 1 })); try { locked.r = 2; } catch (e) { log(e.name); } log(locked.r);
      class A { constructor() { this.t = new.target === undefined ? "none" : new.target.name; this.inner = (function () { return new.target === undefined; })(); this.arrow = (() => new.target.name)(); this.after = new.target.name; } }
      class B extends A { constructor() { super(); this.b = new.target.name; } }
      const b = new B(); log(b.t, b.inner, b.arrow, b.after, b.b);

      // numbers
      for (const n of [NaN, Infinity, -Infinity, -0, 1.9, -1.9, 2147483648, 4294967296.5, -2147483649, 9007199254740993, 1e300, "7", null]) log(n | 0, n >>> 0, n << 1, n >> 1, ~n, n ^ 1, n & 3);
      log(1 / (-0 | 0), 1 << 33, -1 >>> 0, -1 >>> 31, 5 >>> 32);
      for (const T of [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array]) {
        const t = new T(3); t[0] = -1.5; t[1] = 300.5; t[2] = 4294967297; t[3] = 1; t["-1"] = 1; t[0.5] = 1; log(T.name, t[0], t[1], t[2], t[3], t[-1], t[0.5], t["1"], t.length);
      }
      const big = new BigUint64Array(1); big[0] = -1n; log(big[0], new BigInt64Array(big.buffer)[0]);
      const view = new Uint16Array(new Uint8Array([1, 2, 3, 4, 5, 6]).buffer, 2, 2); log(view[0], view[1], view[2]);

      // arrays and their iterators
      const queue = [1, 2, 3]; log(queue.shift(), queue, queue.length); const holes = [1, , 3]; holes.shift(); log(0 in holes, holes.length, [].shift());
      class Mine extends Array { *[Symbol.iterator]() { yield "mine"; } } log([...new Mine(1, 2)].length, (() => { for (const x of new Mine(1, 2)) return x; })());
      const own = [1, 2]; own[Symbol.iterator] = function* () { yield "own"; }; for (const x of own) log(x); const [first] = own; log(first);
      const usual = Array.prototype[Symbol.iterator]; Array.prototype[Symbol.iterator] = function* () { yield "patched"; }; const patched = []; for (const x of [1, 2]) patched.push(x); Array.prototype[Symbol.iterator] = usual; log(patched); for (const x of [1, 2]) patched.push(x); log(patched);

      // truth and equality
      const o = {}; log([undefined, null, NaN, 0, -0, "", 0n, false].some(Boolean), [o, "0", 1, -1, 1n, true, Symbol.iterator, () => 0].every(v => v ? true : false), NaN === NaN, o === o, o === {}, "a" + "b" === "ab", 0 === -0, null === undefined, 1n === 1n, true === !0);

      // a very deep recursion is an error that can be caught, again and again
      let depth = 0; const dive = () => { depth++; dive(); }; for (let i = 0; i < 3; i++) { depth = 0; try { dive(); } catch (e) { log(e.name, depth > 500); } }

      // order of microtasks, and a rejection nobody looks at as a task
      const order = []; const p = Promise.resolve();
      (async () => { order.push("a1"); await null; order.push("a2"); await p; order.push("a3"); })(); p.then(() => order.push("t1")).then(() => order.push("t2")).then(() => order.push("t3"));
      Promise.reject(new Error("no")).catch(e => order.push(e.message)); new Promise(r => r(p)).then(() => order.push("adopted")); queueMicrotask(() => order.push("q"));
      setTimeout(() => { log(order); console.log(out.join("\n")); }, 5);
    `, "main.ts", {}, { lowerAsync: true });
    expect(out.replace(/\r/g, "").trim().split("\n")).toEqual(String.raw`
1,true,true,true,undefined
5 5,true,true,true,undefined
2
a 2,true,false,true,undefined
3 {"a":5}
10 10 a,5|c,10 5,10
7 10 10,true,true,true,undefined
TypeError
1 2,false,true,false,undefined true false
2 2,true,true,true,undefined
{"0":"h","1":"i","x":2,"y":2}
c,a
1,2,b,a 0,2|z,1
undefined ab! bb! ! false true
21175 150
undefined 4 149
4 0
TypeError
1
B true B B B
0 0 0 0 -1 1 0
0 0 0 0 -1 1 0
0 0 0 0 -1 1 0
0 0 0 0 -1 1 0
1 1 2 0 -2 0 1
-1 4294967295 -2 -1 0 -2 3
-2147483648 2147483648 0 -1073741824 2147483647 -2147483647 0
0 0 0 0 -1 1 0
2147483647 2147483647 -2 1073741823 -2147483648 2147483646 3
0 0 0 0 -1 1 0
0 0 0 0 -1 1 0
7 7 14 3 -8 6 3
0 0 0 0 -1 1 0
Infinity 2 4294967295 1 5
Int8Array -1 44 1 undefined undefined undefined 44 3
Uint8Array 255 44 1 undefined undefined undefined 44 3
Uint8ClampedArray 0 255 255 undefined undefined undefined 255 3
Int16Array -1 300 1 undefined undefined undefined 300 3
Uint16Array 65535 300 1 undefined undefined undefined 300 3
Int32Array -1 300 1 undefined undefined undefined 300 3
Uint32Array 4294967295 300 1 undefined undefined undefined 300 3
Float32Array -1.5 300.5 4294967296 undefined undefined undefined 300.5 3
Float64Array -1.5 300.5 4294967297 undefined undefined undefined 300.5 3
18446744073709551615 -1
1027 1541 undefined
1 2,3 2
false 2 undefined
1 mine
own
own
patched
patched,1,2
false true false true false true true false true true
RangeError true
RangeError true
RangeError true
a1,a2,t1,no,q,a3,t2,t3,adopted`.trim().split("\n"));
  }, 120000);

  it("await of something that is not a promise goes on, without the async lowering too", async () => {
    const out = await compileAndRun("const o = []; async function f() { await null; o.push(1); await undefined; o.push(2); await 3; o.push(3); } f(); setTimeout(() => console.log(o.join()), 5);");
    expect(out.trim()).toBe("1,2,3");
  }, 120000);
});
