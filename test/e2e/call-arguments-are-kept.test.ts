import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Calls with as many arguments shared one array, so a call inside a default value overwrote the arguments that came after it
const source = `
const log = (...a: any[]) => console.log(a.map((x) => JSON.stringify(x) ?? "undefined").join(" "));
// A default that calls a function with as many arguments, between the reads of the parameters
function three(x: any, y: any, z: any) { return [x, y, z].length; }
function withDefault(a: any, b: any = three(7, 8, 9), c?: any) { return [a, b, c]; }
log(withDefault(1, undefined, 3)); log(withDefault.call(null, 1, undefined, 3)); log(withDefault.bind(null)(1, undefined, 3)); log((withDefault as any).bind(null, 1)(undefined, 3)); log(withDefault.apply(null, [1, undefined, 3]));
function restAfterDefault(a: any = three(7, 8, 9), ...rest: any[]) { three(4, 5, 6); return [a, rest]; }
log(restAfterDefault(undefined, 2, 3)); log(restAfterDefault.call(null, undefined, 2, 3));
// arguments is read after another call, and written
function args(this: any, a: any, b: any) { three(4, 5, 6); two(0, 0); arguments[0] = "w"; const seen = Array.prototype.slice.call(arguments); return [this, seen, arguments.length]; }
function two(a: any, b: any) { return a + b; }
log(args.call("t", 1, 2)); log(args.bind("t")(1, 2)); log(args.bind("t", 1)(2, 3));
// A function that calls itself through call, with as many arguments each time
function depth(n: number, acc: any): any { if (n === 0) return acc; const r = depth.call(null, n - 1, [n, acc]); return [n, r.length, acc]; }
log(depth(3, "x"));
// The generator and the closures run long after the call
function* gen(a: any, b: any) { yield a; yield b; yield arguments.length; }
const g = gen.call(null, 1, 2); two(8, 9); log([...(g as any)]);
function later(a: any, b: any) { return () => [a, b, arguments[1]]; }
const l = later.call(null, 1, 2), m = later.bind(null)(3, 4); two(8, 9); log(l(), m());
// No arguments at all, more than the calls have room for, and a bound function's this
function count(this: any) { return [this == null || this === globalThis, arguments.length, arguments[6]]; }
log((count as any).call()); log((count as any).call(undefined)); log((count as any).call(null, 1, 2, 3, 4, 5, 6)); log((count as any).call(null, 1, 2, 3, 4, 5, 6, 7)); log((count as any).bind()(1)); log((count as any).bind(null, 1, 2, 3)(4, 5, 6, 7));
// Built-in functions, whose callback takes as many arguments
log(Array.prototype.reduce.call([1, 2, 3], ((t: any, x: any) => two(t, x)) as any, 10)); log(Array.prototype.map.call([1, 2], (x: any, i: any, all: any) => three(x, i, all) + x)); log([3, 1, 2].sort(two.bind(null, 0) as any).length); log(Math.max.call(null, 1, 5, 3)); log((Function.prototype.call as any).call(two, null, 1, 2));
new (class { constructor(a: any, b = three(1, 2, 3), c?: any) { log([a, b, c]); } } as any)(1, undefined, 3);
const p = Promise.resolve(5); p.then.call(p, (v: any) => { log(["then", v]); }, undefined as any);
`;
// What Node prints
const expected = `
[1,3,3]
[1,3,3]
[1,3,3]
[1,3,3]
[1,3,3]
[3,[2,3]]
[3,[2,3]]
["t",["w",2],2]
["t",["w",2],2]
["t",["w",2,3],3]
[3,3,"x"]
[1,2,2]
[1,2,2] [3,4,4]
[true,0,null]
[true,0,null]
[true,6,null]
[true,7,7]
[true,1,null]
[true,7,7]
16
[4,5]
3
5
3
[1,3,3]
["then",5]
`.trim();

describe("the arguments of a call", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`keep their values while the function and the functions it calls run${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
