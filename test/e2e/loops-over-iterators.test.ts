import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("loops over iterators", () => {
  // What is expected is what Node prints
  it("take the values of built-in iterators directly, and still follow the protocol where a program can see it", async () => {
    const out = await compileAndRun(`
const log = (...a: any[]) => console.log(a.map(x => JSON.stringify(x) ?? String(x)).join(" "));
const m = new Map([["a", 1], ["b", 2]]);
for (const [k, v] of m) log(k, v);
for (const x of new Set([1, 2])) { if (x === 1) continue; log(x); }
for (const c of "aé😀") log(c);
const grow = [1, 2]; for (const x of grow) { if (x < 3) grow.push(x + 2); log(x); }
for (const x of [[1, undefined, 3]].flat()) log(x);
function first(xs: Iterable<any>) { for (const x of xs) return x; return "none"; }
log(first([]), first([7, 8]), first(m.keys()), first([5].entries()));
const it = [1, 2, 3][Symbol.iterator](); for (const x of it) { log("it", x); break; } log([...it]); log([...it]);
function* gen() { try { yield 1; yield 2; } finally { log("closed"); } }
for (const x of gen()) { log(x); break; }
const own = { i: 0, [Symbol.iterator]() { return this; }, next() { return { done: this.i > 1, value: this.i++ }; }, return() { log("return"); return {}; } };
for (const x of own) { log("own", x); if (x === 1) break; }
try { for (const x of { [Symbol.iterator]() { return {} as any; } } as any) log(x); } catch (e: any) { log(e.name); }
try { for (const x of 5 as any) log(x); } catch (e: any) { log(e.name); }
const proto = Object.getPrototypeOf([][Symbol.iterator]()); const real = proto.next;
proto.next = function (this: any) { const r = real.call(this); return r.done ? r : { done: false, value: r.value * 10 }; };
const tens: number[] = []; for (const x of [1, 2]) tens.push(x); proto.next = real; log(tens);
const after: number[] = []; for (const x of [1, 2]) after.push(x); log(after);
const fns: (() => any)[] = []; for (const x of [1, 2, 3]) fns.push(() => x); log(fns.map(f => f()));
async function waits() { const out: any[] = []; for (const x of [1, 2]) { out.push(await Promise.resolve(x)); } for await (const y of [Promise.resolve(3), 4]) out.push(y); return out; }
waits().then(r => log(r));
// the names of built-ins, read from the same place in the code for different objects
const s = "in" + "cludes"; for (const x of [[1], "1", [2]] as any[]) log(x.includes("1"), x[s]("1"), x.length);
const keys = ["pu" + "sh"]; log(keys.includes("push"), Object.keys({ ["x" + 1]: 1 }), ({ ["x" + 1]: 5 } as any).x1);
(Array.prototype as any).extra = function () { return "extra"; }; log(([] as any).extra()); delete (Array.prototype as any).extra; log(typeof ([] as any).extra);
`, "main.ts", {}, { lowerAsync: true });
    expect(out.trim().split("\n").map(l => l.trim())).toEqual([
      "\"a\" 1",
      "\"b\" 2",
      "2",
      "\"a\"",
      "\"é\"",
      "\"😀\"",
      "1",
      "2",
      "3",
      "4",
      "1",
      "undefined",
      "3",
      "\"none\" 7 \"a\" [0,5]",
      "\"it\" 1",
      "[2,3]",
      "[]",
      "1",
      "\"closed\"",
      "\"own\" 0",
      "\"own\" 1",
      "\"return\"",
      "\"TypeError\"",
      "\"TypeError\"",
      "[10,20]",
      "[1,2]",
      "[1,2,3]",
      "false false 1",
      "true true 1",
      "false false 1",
      "true [\"x1\"] 5",
      "\"extra\"",
      "\"undefined\"",
      "[1,2,3,4]"
    ]);
  }, 120000);
});
