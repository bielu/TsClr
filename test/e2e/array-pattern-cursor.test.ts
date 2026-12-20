import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Array patterns go through a cursor of the runtime (JSRuntime.Destructure) instead of calling next() and reading done and value.
// What a program can see of the iterator protocol must stay the same: how often next is read and called, and when return is.
describe("array patterns", () => {
  for (const lowerAsync of [false, true]) {
    it(`take the same steps as in Node${lowerAsync ? " (lowered async)" : ""}`, async () => {
      const out = await compileAndRun(String.raw`
      const out = [];
      const log = (...v) => out.push(v.map(x => typeof x === "string" ? x : JSON.stringify(x) ?? String(x)).join(" "));
      const [a, b, c] = [1, 2]; log(a, b, c);
      const [, second, , fourth = "d4"] = [1, 2, 3]; log(second, fourth);
      const holes = [1, , 3]; const [h1, h2 = "gap", h3] = holes; log(h1, h2, h3);
      const [first, ...rest] = [1, 2, 3, 4]; log(first, rest); const [...all] = []; log(all);
      const [[n1, n2], { k }] = [[5, 6], { k: 7 }]; log(n1, n2, k);
      const grow = [1]; const [g1, g2 = grow.push(9) && "pushed", g3] = grow; log(g1, g2, g3, grow);
      let steps = 0, closed = 0;
      const counted = { [Symbol.iterator]() { let i = 0; return { next() { steps++; return { done: i >= 3, value: i++ }; }, return() { closed++; return {}; } }; } };
      const [c1] = counted; log(c1, steps, closed);
      const [d1, d2, d3, d4] = counted; log(d1, d2, d3, d4, steps, closed);
      const [...r] = counted; log(r, closed);
      function* gen() { try { yield 1; yield 2; yield 3; } finally { log("finally"); } }
      const [y1, y2] = gen(); log(y1, y2);
      let nextReads = 0; const reads = { [Symbol.iterator]() { return { get next() { nextReads++; let i = 0; return () => ({ done: i > 5, value: i++ }); } }; } };
      const [e1, e2, e3] = reads; log(e1, e2, e3, nextReads);
      const bad = { [Symbol.iterator]() { return { next() { throw new Error("next failed"); }, return() { closed += 100; return {}; } }; } };
      try { const [z] = bad; } catch (e) { log(e.message, closed); }
      const [s1, s2, ...sr] = "h😀llo"; log(s1, s2, sr);
      const [[mk, mv]] = new Map([["key", "val"]]); log(mk, mv);
      const [t1, t2] = new Set(["x", "y", "z"]); log(t1, t2);
      const [u1, u2] = new Uint8Array([7, 8]); log(u1, u2);
      class Mine extends Array { *[Symbol.iterator]() { yield "mine"; } } const [m1, m2] = new Mine(1, 2); log(m1, m2);
      const own = [1, 2]; own[Symbol.iterator] = function* () { yield "own"; }; const [o1, o2] = own; log(o1, o2);
      const usual = Array.prototype[Symbol.iterator]; Array.prototype[Symbol.iterator] = function* () { yield "patched"; }; const [p1, p2] = [1, 2]; Array.prototype[Symbol.iterator] = usual; log(p1, p2);
      for (const [key, value] of Object.entries({ x: 1, y: 2 })) log(key, value);
      for (const [key, [inner = "def"] = []] of [["a", [1]], ["b"]]) log(key, inner);
      function params([pa, pb = "pdef"], ...[pr]) { return [pa, pb, pr]; } log(params([1], 2));
      const arrow = ([q1, ...qr]) => q1 + qr.length; log(arrow("abc"));
      try { throw [1, 2]; } catch ([ca, cb]) { log(ca, cb); }
      for (const x of [null, undefined, 5, {}]) { try { const [w] = x; log("no error", w); } catch (e) { log(e.name); } }
      log((() => { function args() { const [x1, x2] = arguments; return [x1, x2]; } return args(4, 5); })());
      const live = [1, 2, 3]; const [l1, l2 = (live.length = 1, "cut"), l3 = "gone"] = live; log(l1, l2, l3);
      console.log(out.join("\n"));
      `, "main.ts", {}, { lowerAsync });
      expect(out.replace(/\r/g, "").trim().split("\n")).toEqual(String.raw`
1 2 undefined
2 d4
1 gap 3
1 [2,3,4]
[]
5 6 7
1 pushed undefined [1,9]
0 1 1
0 1 2 undefined 5 1
[0,1,2] 1
finally
1 2
0 1 2 1
next failed 1
h 😀 ["l","l","o"]
key val
x y
7 8
mine undefined
own undefined
patched undefined
x 1
y 2
a 1
b def
[1,"pdef",2]
a2
1 2
TypeError
TypeError
TypeError
TypeError
[4,5]
1 2 3`.trim().split("\n"));
    }, 120000);
  }
});
