import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Functions make theirs when asked, a property read remembers a place, and an object literal does not look at prototypes
const source = `
const log = (...a: any[]) => console.log(a.map((x) => JSON.stringify(x) ?? "undefined").join(" "));
// An object literal makes its properties itself: a setter or a read-only property further up is not asked
Object.defineProperty(Object.prototype, "viaSetter", { set() { console.log("setter called"); }, configurable: true });
Object.defineProperty(Object.prototype, "readOnly", { value: 0, writable: false, configurable: true });
const lit: any = { viaSetter: 1, readOnly: 2, a: 1, ["a"]: 3, b: 4 }; log(lit, Object.keys(lit)); lit.viaSetter = 5; log(lit.viaSetter);
delete (Object.prototype as any).viaSetter; delete (Object.prototype as any).readOnly;
const self: any = { one: 1, one2: 1, get two() { return this.one + 1; } }; log(self.two, Object.keys(self));
// A function's own properties are made when they are first asked for
const named = function foo(a: any, b: any) {} as any, arrow = (a: any) => a;
log(Object.getOwnPropertyNames(arrow)); log("name" in named, "nope" in named, Object.hasOwn(named, "length"), Object.hasOwn(arrow, "prototype"));
log(named.length, named.name, typeof named.prototype, named.prototype.constructor === named, (arrow as any).prototype, arrow.length);
const f2 = function () {} as any; f2.extra = 1; log(Object.keys(f2), f2.name, Object.hasOwn(f2, "prototype")); delete f2.name; log(Object.hasOwn(f2, "name"), f2.name);
const f3 = function () {} as any; Object.defineProperty(f3, "name", { value: "given" }); log(f3.name, f3.length); const f4 = function () {} as any; f4.prototype = { x: 1 }; log(new f4().x, "x" in new f4());
const f5 = Object.freeze(function frozen() {}) as any; log(Object.isFrozen(f5), f5.name); log(Object.getOwnPropertyDescriptor(function q(a: any) {}, "length"));
// One read sees objects of many kinds: the same names at other places, missing, inherited, a getter, a removed one, many properties
const many: any = {}; for (let i = 0; i < 20; i++) many["k" + i] = i; many.x = "many";
const gone: any = { w: 0, x: "gone", y: 2 }; delete gone.w;
class Base { get x() { return "getter"; } } class Own extends Base { z = 1; }
const kinds: any[] = [{ x: "first" }, { w: 1, x: "second" }, { y: 1 }, Object.create({ x: "inherited" }), new Base(), new Own(), gone, many, Object.assign(() => 1, { x: "function" }), [1], { x: undefined }, { get x() { return "own getter"; } }, { set x(v: any) {} }, "text", 5];
const read = (o: any) => o.x; for (let pass = 0; pass < 2; pass++) log(kinds.map((k) => read(k) ?? null)); delete gone.x; log(read(gone) ?? null, gone); gone.x = 1; log(Object.keys(gone)); many.k3 = "new"; delete many.k0; many.k0 = "last"; log(many.k3, Object.keys(many).slice(-2), many.k19);
// Symbols as keys, and Object.keys without them
const s = Symbol("s"), o: any = { [s]: 1, plain: 2, [Symbol.toStringTag]: "T" }; log(o[s], Object.keys(o), Object.getOwnPropertySymbols(o).length, String(o), s in o); for (const k in o) log(k);
// Array properties that look like numbers
const arr: any = [1, 2]; arr["01"] = "a"; arr["+1"] = "b"; arr[" 1"] = "c"; arr["1"] = 5; log(arr.length, arr["01"], arr["+1"], arr[" 1"], arr[1], Object.keys(arr));
Object.defineProperty(lit, "lazy", { get: () => 7, configurable: true }); log(lit.lazy, Object.keys(lit)); Object.defineProperty(lit, "lazy", { value: 8 }); log(lit.lazy, Object.getOwnPropertyDescriptor(lit, "lazy"));
class NT { constructor() { const f = () => new.target; log(f() === NT); } } new NT(); function nt(this: any) { return new.target; } log((nt as any)() === undefined, typeof new (function (this: any) { this.v = new.target; } as any)().v); log((nt as any).call(null) === undefined);
`;
// What Node prints
const expected = `
{"viaSetter":1,"readOnly":2,"a":3,"b":4} ["viaSetter","readOnly","a","b"]
5
2 ["one","one2","two"]
["length","name"]
true false true false
2 "foo" "object" true undefined 1
["extra"] "f2" true
false ""
"given" 0
1 true
true "frozen"
{"value":1,"writable":false,"enumerable":false,"configurable":true}
["first","second",null,"inherited","getter","getter","gone","many","function",null,null,"own getter",null,null,null]
["first","second",null,"inherited","getter","getter","gone","many","function",null,null,"own getter",null,null,null]
null {"y":2}
["y","x"]
"new" ["x","k0"] 19
1 ["plain"] 2 "[object T]" true
"plain"
2 "a" "b" "c" 5 ["0","1","01","+1"," 1"]
7 ["viaSetter","readOnly","a","b"]
8 {"value":8,"writable":false,"enumerable":false,"configurable":true}
true
true "function"
true
`.trim();

describe("the own properties of an object", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`are those the language gives, whatever way the runtime keeps them${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
