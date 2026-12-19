import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// new Set(iterable) was empty, with no error, for anything but an array: the iterator object was called as if it were its
// next method, inside a catch that dropped the error. new Map(iterable) only read arrays.
const source = `
const it: any = { [Symbol.iterator]() { let n = 0; return { next() { n++; return { done: n > 2, value: n }; } }; } };
function* g() { yield 1; yield 2; }
function* pairs() { yield ["a", 1]; yield ["b", 2]; }
const m = new Map<any, any>([["a", 1], ["b", 2]]);
const out: any[] = [];
out.push([...new Set(it)].join(), [...new Set(g())].join(), [...new Set(m.keys())].join(), [...new Set(new Set([1, 2]))].join(), [...new Set("aba")].join());
const copy = new Map(m); copy.set("c", 3);
out.push(copy.size, m.size, new Map(pairs() as any).get("b"), new Map(m.entries()).get("a"), new Map([["k"]] as any).has("k"));
for (const make of [() => new Set(5 as any), () => new Map([1] as any), () => new Set((function* () { throw new TypeError("mine"); })())]) {
  try { make(); out.push("no error"); } catch (e: any) { out.push(e instanceof TypeError); }
}
out.push(new Set(null).size, new Map(undefined).size);
console.log(out.join(" "));
`;
const expected = "1,2 1,2 a,b 1,2 a,b 3 2 2 1 true true true true 0 0";

describe("new Set and new Map from an iterable", () => {
  it("read any iterable", async () => {
    expect((await compileAndRun(source, "main.ts")).trim()).toBe(expected);
  }, 120000);
});
