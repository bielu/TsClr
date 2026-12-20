import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The receiver of every method call in a function is kept in one local while the method is read, and an undeclared name is read by one helper
const source = `
const log = (...a: any[]) => console.log(a.map((x) => JSON.stringify(x) ?? "undefined").join(" "));
// What is evaluated in which order, and which receiver a method gets, when calls are nested in each other
const order: string[] = []; const step = <T>(name: string, value: T): T => { order.push(name); return value; };
const make = (id: string): any => ({ id, who(...a: any[]) { return [this.id, ...a]; }, next() { return make(id + "'"); }, key: "who" });
const a = make("a"), b = make("b");
log(a.who(b.who(a.next().who(1)), b.next().next().who(2))); log(a[b.who("x") && "who"](b[a.key](3)), a[step("key", "who")](step("arg", 1)));
log(step("object", a).who(step("one", 1), step("two", b).who(step("three", 3)), ...step("rest", [4, 5])), order);
log(a.who(1, 2, 3, 4, 5, 6, b.who(7), 8), a.who(...[b.who(1)], 2)); log(a?.who?.(1), a.missing?.(step("not evaluated", 1)), (a.who)(2), a.next?.()?.who(b.who()));
function self(...a: any[]) { return ["self", ...a]; } log(self(self(1), self()), (0, a.next().who.bind(b))(1)); log(self.call(undefined, self.apply(undefined, [1, 2])));
try { a.nothing(step("argument first", 1)); } catch (e: any) { log(e.name, order.at(-1)); } try { (a.gone as any).deep(step("never", 1)); } catch (e: any) { log(e.name, order.at(-1)); }
let target = make("first"); log(target.who((target = make("second")).who(), target.who())); let fn: any = () => "old"; log(fn((fn = () => "new")()), fn());
class P { v = 1; get(n: number) { return this.v + n; } } class Q extends P { get(n: number) { return super.get(super.get(n)) * 2; } all() { return [1, 2].map((x) => this.get(this.get(x))); } } log(new Q().get(1), new Q().all());
function* gen(): any { log(a.who(yield 1, b.who(yield 2))); return a[yield 3](yield 4); } const g = gen(); g.next(); g.next("x"); g.next("y"); g.next("who"); log(g.next("z"));
// Reads of names that are not declared in the module
log(typeof Map, typeof nothingLikeThis, Object.keys({ z: 1 }), [parseInt("7"), isNaN(NaN), Infinity, undefined]); declare const nothingLikeThis: any;
try { nothingLikeThis; } catch (e: any) { log(e.name, e.message); } try { nothingLikeThis.x(step("never", 1)); } catch (e: any) { log(e.name, e.message, order.at(-1)); }
let reads = 0; Object.defineProperty(globalThis, "counted", { get() { return ++reads; }, configurable: true }); declare const counted: number; log(counted + counted, reads);
(globalThis as any).later = 1; declare let later: any; log(later); (globalThis as any).later = undefined; log(later); delete (globalThis as any).later; try { later; } catch (e: any) { log(e.message); }
for (let i = 0; i < 3; i++) { (globalThis as any)["extra" + i] = i; try { log(typeof later, (globalThis as any).extra1); } finally { delete (globalThis as any)["extra" + i]; } } log(typeof toString, typeof hasOwnProperty);
(async () => { log(a.who(await a.who(1), b.who(await 2))); try { log(a.who(await Promise.reject(new Error("no")))); } catch (e: any) { log(e.message); } finally { log(b.who(a.who())); } })();
`;
// What Node prints
const expected = `
["a",["b",["a'",1]],["b''",2]]
["a",["b",3]] ["a",1]
["a",1,["b",3],4,5] ["key","arg","object","one","two","three","rest"]
["a",1,2,3,4,5,6,["b",7],8] ["a",["b",1],2]
["a",1] undefined ["a",2] ["a'",["b"]]
["self",["self",1],["self"]] ["b",1]
["self",["self",1,2]]
"TypeError" "argument first"
"TypeError" "argument first"
["first",["second"],["second"]]
"old" "new"
6 [16,20]
["a","x",["b","y"]]
{"value":["a","z"],"done":true}
"function" "undefined" ["z"] [7,true,null,null]
"ReferenceError" "nothingLikeThis is not defined"
"ReferenceError" "nothingLikeThis is not defined" "argument first"
3 2
1
undefined
"later is not defined"
"undefined" undefined
"undefined" 1
"undefined" undefined
"function" "function"
["a",["a",1],["b",2]]
"no"
["b",["a"]]
`.trim();

describe("calls nested in each other, and names that are not declared", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`are evaluated in order, with the right receiver and value${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
