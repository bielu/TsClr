import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The expected output is what Node prints
describe("object literal order", () => {
  for (const lowerAsync of [false, true]) {
    it("decides which property of a name is kept" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
const t = (n: string, f: () => any) => { try { console.log(n, JSON.stringify(f())); } catch (e: any) { console.log(n, "threw", e.constructor.name, e.message); } };
t("get then value", () => { const o: any = { get a() { return 1; }, a: 2 }; o.a = 3; return [o.a, Object.getOwnPropertyDescriptor(o, "a")]; });
t("value then get", () => { const o: any = { a: 2, get a() { return 1; } }; return [o.a, typeof Object.getOwnPropertyDescriptor(o, "a")!.get]; });
t("get then method", () => { const o: any = { get a() { return 1; }, a() { return 2; } }; return o.a(); });
t("get then computed", () => { const k = "a"; const o: any = { get a() { return 1; }, [k]: 2 }; return o.a; });
t("get then spread", () => { const o: any = { get a() { return 1; }, ...{ a: 2 } }; return [o.a, Object.keys(o)]; });
t("literal order", () => { const log: string[] = []; const k = (x: string) => { log.push(x); return x; }; const o: any = { [k("a")]: 1, get [k("b")]() { return 2; }, [k("c")]: 3, set [k("b")](v: any) { log.push("set" + v); }, d: 4 }; o.b = 9; return [Object.keys(o), o.b, log]; });
t("literal replace", () => { const o: any = { get a() { return 1; }, set a(v) { }, b: 1, get b() { return 2; }, set c(v: any) { throw 1; }, ["c"]: 5 }; return [o, Object.keys(o)]; });
t("accessor after value", () => { const o: any = { a: 1, set a(v: any) { } }; return [o.a === undefined, Object.getOwnPropertyDescriptor(o, "a")!.get === undefined]; });
t("computed proto", () => { const o: any = { ["__proto__"]: 1 }; return Object.keys(o); });
t("symbol key", () => { const s = Symbol("s"); const o: any = { [s]: 1, get [Symbol.iterator]() { return 2; } }; return [o[s], o[Symbol.iterator], Object.getOwnPropertySymbols(o).length]; });
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`get then value [3,{"value":3,"writable":true,"enumerable":true,"configurable":true}]
value then get [1,"function"]
get then method 2
get then computed 2
get then spread [2,["a"]]
literal order [["a","b","c","d"],2,["a","b","c","b","set9"]]
literal replace [{"a":1,"b":2,"c":5},["a","b","c"]]
accessor after value [true,true]
computed proto ["__proto__"]
symbol key [1,2,2]`.split("\n").sort());
    }, 120000);
  }
});
