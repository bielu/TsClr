import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Short cuts of the runtime must not show: step results that are fields until looked at, the byte index of an object's names,
// spread without a list of keys, calls that remember where on the prototype chain the method was
const source = `
const log = (...a: any[]) => console.log(a.map((x) => JSON.stringify(x) ?? "undefined").join(" "));
// A step result is an ordinary object
const it1 = [1, 2][Symbol.iterator]() as any; const r = it1.next();
log(Object.keys(r), Object.getOwnPropertyDescriptor(r, "value"), r.hasOwnProperty("done"), "value" in r, r.then, { ...r });
r.value = 5; r.extra = true; delete r.done; log(r, r.value, r.done); const s = it1.next(); s.done = "x"; log(s.value, s.done, Object.entries(s));
function* g(): any { const got = yield 1; return got; } const gen = g(); const g1 = gen.next(), g2 = gen.next("in"); log(Object.keys(g1), g1, g2, gen.next());
const frozen: any = Object.freeze([7].values().next()); log(frozen.value, Object.isFrozen(frozen), Object.getPrototypeOf(frozen) === Object.prototype);
log(Promise.resolve([1].values().next()) instanceof Promise);
// Names: few, more than the list without an index, more than the small index, names that differ in one place only, removal
for (const n of [8, 9, 16, 17, 99, 100, 101, 102, 300]) {
  const o: any = {}; for (let i = 0; i < n; i++) o["k" + String.fromCharCode(97 + i % 26) + i + "end"] = i; o[""] = "empty";
  let wrong = 0; for (let i = 0; i < n; i++) if (o["k" + String.fromCharCode(97 + i % 26) + i + "end"] !== i) wrong++;
  for (let i = 0; i < n; i += 2) delete o["k" + String.fromCharCode(97 + i % 26) + i + "end"];
  for (let i = 0; i < n; i++) if (("k" + String.fromCharCode(97 + i % 26) + i + "end" in o) !== (i % 2 === 1)) wrong++;
  o.again = 1; o["ka0end"] = "back"; log(n, wrong, Object.keys(o).length, o[""], o.missing, Object.keys(o).slice(-2), o["ka0end"]);
}
// Spread: order, replacing, getters, symbols, hidden and numeric names, what is frozen
const sym = Symbol("s"); const from: any = { b: 1, a: 2, [sym]: 3 }; Object.defineProperty(from, "hidden", { value: 4, enumerable: false });
const copy: any = { a: 0, z: 9, ...from, z2: 1 }; log(Object.keys(copy), copy.a, copy[sym], copy.hidden);
let reads = 0; const lazy = { x: 1, get y() { reads++; return 2; } }; const c2: any = { ...lazy, ...lazy }; log(c2, reads, Object.getOwnPropertyDescriptor(c2, "y")!.value);
log({ ...{ q: 1, 2: "two", 1: "one" } }, { ...Object.freeze({ f: 1 }), f: 2 }, { ...[1, 2] }, { ...null });
const c3: any = { ...Object.freeze({ f: 1 }) }; c3.f = 3; log(c3); const self: any = { m: 1 }; log({ ...self, ...self });
// One call site, many receivers
const call = (x: any, ...a: any[]) => x.slice(...a); const one = (x: any) => x.toString(); const at = (x: any) => x.at(0);
for (let i = 0; i < 3; i++) log(call("hello", 1), call([1, 2, 3], 1), call({ slice: () => "own" }), one("s"), one(5), one([1, 2]), one({}), one({ toString: () => "mine" }), at("xy"), at([3]));
class A { who() { return "A"; } get f() { return () => "getter of " + this.who(); } static make() { return "A.make"; } } class B extends A { who() { return "B" + super.who(); } } class C extends B {}
const who = (x: any) => x.who(), f = (x: any) => x.f(), make = (x: any) => x.make(); const b1: any = new B(), c1: any = new C(); log(who(new A()), who(b1), who(c1), f(c1), make(A), make(B), make(C));
b1.who = () => "own"; log(who(b1), who(c1)); delete b1.who; log(who(b1)); (C.prototype as any).who = () => "late"; log(who(c1), who(b1)); Object.setPrototypeOf(c1, { who: () => "moved" }); log(who(c1));
(String.prototype as any).shout = function () { return this.toUpperCase() + "!"; }; (Number.prototype as any).twice = function () { return this * 2; }; log(("a" as any).shout(), (4 as any).twice(), (1.5).toFixed(2), "a,b".split(",").map((x) => x.trim()));
log((function () { return arguments.length; }).call(null, 1, 2), Math.max.apply(null, [1, 3]), ((n: number) => n).bind(null, 4)());
const named = function thing() {}; const len = (x: any) => x.name(); try { len(named); } catch (e: any) { log(e.name); } try { (undefined as any).go(); } catch (e: any) { log(e.name); } try { ("s" as any).nothing(); } catch (e: any) { log(e.name); } try { ([] as any).length(); } catch (e: any) { log(e.name); }
const p: any = new Proxy({}, { get: (_t, k) => () => "proxied " + String(k) }); log(who(p)); const nul = Object.create(null); nul.who = () => "bare"; log(who(nul)); try { who(Object.create(null)); } catch (e: any) { log(e.name); }
// Random bytes: all of a view and nothing around it, never the same twice
const buffer = new Uint8Array(40); const view = new Uint8Array(buffer.buffer, 8, 16); crypto.getRandomValues(view); log(buffer.slice(0, 8).every((x) => x === 0), buffer.slice(24).every((x) => x === 0), view.some((x) => x !== 0));
const ids = new Set<string>(); for (let i = 0; i < 2000; i++) ids.add(Array.from(crypto.getRandomValues(new Uint8Array(16))).join()); log(ids.size, crypto.getRandomValues(new Uint8Array(5000)).some((x) => x !== 0), crypto.getRandomValues(new Uint32Array(3)).length);
`;
// What Node prints
const expected = `
["value","done"] {"value":1,"writable":true,"enumerable":true,"configurable":true} true true undefined {"value":1,"done":false}
{"value":5,"extra":true} 5 undefined
2 "x" [["value",2],["done","x"]]
["value","done"] {"value":1,"done":false} {"value":"in","done":true} {"done":true}
7 true true
true
8 0 7 "empty" undefined ["again","ka0end"] "back"
9 0 7 "empty" undefined ["again","ka0end"] "back"
16 0 11 "empty" undefined ["again","ka0end"] "back"
17 0 11 "empty" undefined ["again","ka0end"] "back"
99 0 52 "empty" undefined ["again","ka0end"] "back"
100 0 53 "empty" undefined ["again","ka0end"] "back"
101 0 53 "empty" undefined ["again","ka0end"] "back"
102 0 54 "empty" undefined ["again","ka0end"] "back"
300 0 153 "empty" undefined ["again","ka0end"] "back"
["a","z","b","z2"] 2 3 undefined
{"x":1,"y":2} 2 2
{"1":"one","2":"two","q":1} {"f":2} {"0":1,"1":2} {}
{"f":3}
{"m":1}
"ello" [2,3] "own" "s" "5" "1,2" "[object Object]" "mine" "x" 3
"ello" [2,3] "own" "s" "5" "1,2" "[object Object]" "mine" "x" 3
"ello" [2,3] "own" "s" "5" "1,2" "[object Object]" "mine" "x" 3
"A" "BA" "BA" "getter of BA" "A.make" "A.make" "A.make"
"own" "BA"
"BA"
"late" "BA"
"moved"
"A!" 8 "1.50" ["a","b"]
2 3 4
"TypeError"
"TypeError"
"TypeError"
"TypeError"
"proxied who"
"bare"
"TypeError"
true true true
2000 true 3
`;

describe("hot paths", () => {
  it("short cuts for step results, names, spread, method calls and random bytes do not show", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected.trim());
  });
});
