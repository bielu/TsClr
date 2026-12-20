import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The runtime calls the C# methods behind these through delegates, shares one iterator prototype and makes a stack when it is read
const source = `
const log = (...a: any[]) => console.log(a.map((x) => JSON.stringify(x) ?? "undefined").join(" "));
// The iterators of arrays, maps, sets and strings have their next on a prototype they share
const a = [1, 2][Symbol.iterator]() as any, b = new Map([["k", 1]]).entries() as any;
log(Object.getOwnPropertyNames(a), typeof a.next, a[Symbol.iterator]() === a, "next" in a); log(a.next(), a.next(), a.next(), a.next()); log(b.next(), b.next());
try { a.next.call({}); log("no error"); } catch (e: any) { log(e.name); }
const grown = [1]; const seen: number[] = []; for (const x of grown) { seen.push(x); if (x < 4) grown.push(x + 1); } log(seen, [..."h\\u{1F600}i"], [...new Set([1, 1, 2]).values()]);
const two = [[1, 2].values(), [3, 4].values()]; log(two[0].next(), two[1].next(), two[0].next()); const [p, ...q] = new Set([5, 6, 7]); log(p, q); log([...[1, 2, 3].values().map((x: number) => x * 2)]);
// Methods and getters of built-in objects, with every kind of result, and what they throw
const m = new Map<any, any>(); log(m.set("a", 1) === m, m.size, m.get("a"), m.has("b"), m.delete("a"), m.clear(), m.size); m.forEach(() => log("never"));
m.set(NaN, 1).set(-0, 2); log(m.get(NaN), m.get(0), [...m.keys()].length); try { m.forEach(() => { throw new RangeError("from the callback"); }); } catch (e: any) { log(e.name, e.message, e instanceof RangeError); }
try { new URL("not a url"); } catch (e: any) { log(e instanceof TypeError); } try { new Map([1] as any); } catch (e: any) { log(e.name); } const c = new AbortController(); log(c.signal.aborted); c.abort(); log(c.signal.aborted); try { c.signal.throwIfAborted(); } catch (e: any) { log(e.name); }
// An error's stack is made when it is read, and is an ordinary property
function thrower() { return new Error("boom"); }
const e = thrower(); log(Object.keys(e), Object.getOwnPropertyNames(e).includes("stack"), typeof e.stack, e.stack!.split("\\n")[0], e.stack!.includes("thrower")); e.stack = "mine"; log(e.stack);
class Own extends Error { extra = 1; constructor(m: string) { super(m, { cause: "why" }); this.name = "Own"; } } const o = new Own("own") as any; log(o.name, o.message, o.cause, o.extra, o.stack.includes("own"), String(o));
const d = Object.getOwnPropertyDescriptor(new TypeError("x"), "stack")!; log(d.enumerable); const un = new Error(); log(Object.hasOwn(un, "message"), un.message);
log(Object(1) + 1, new Boolean(false) ? "object" : "none", JSON.stringify([new Number(3), new String("s")]));
`;
// What Node prints
const expected = `
[] "function" true true
{"value":1,"done":false} {"value":2,"done":false} {"done":true} {"done":true}
{"value":["k",1],"done":false} {"done":true}
"TypeError"
[1,2,3,4] ["h","😀","i"] [1,2]
{"value":1,"done":false} {"value":3,"done":false} {"value":2,"done":false}
5 [6,7]
[2,4,6]
true 1 1 false true undefined 0
1 2 2
"RangeError" "from the callback" true
true
"TypeError"
false
true
"AbortError"
[] true "string" "Error: boom" true
"mine"
"Own" "own" "why" 1 true "Own: own"
false
false ""
2 "object" "[3,\\"s\\"]"
`.trim();

describe("built-in objects", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`keep what their methods, getters, iterators and stacks give${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
