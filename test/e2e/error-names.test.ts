import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The expected output is what Node prints
describe("error names", () => {
  for (const lowerAsync of [false, true]) {
    it("are on the prototype, and an assigned one is an ordinary property" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
const t = (n: string, f: () => any) => { try { console.log(n, JSON.stringify(f())); } catch (e: any) { console.log(n, "threw", e.constructor.name, e.message); } };
t("error own", () => [Object.getOwnPropertyNames(new Error("x")).sort(), Object.keys(new TypeError("x")), new TypeError("x").name, new Error("x").hasOwnProperty("name")]);
t("error custom", () => { class E extends Error { constructor(m: string) { super(m); this.name = "Mine"; } } const e = new E("m"); return [e.name, Object.keys(e), String(e), e instanceof E]; });
t("error sub", () => { class E extends TypeError { } const e = new E("m"); return [e.name, e.message, String(e), e.hasOwnProperty("name"), Object.getPrototypeOf(E.prototype) === TypeError.prototype]; });
t("error proto", () => [Error.prototype.name, TypeError.prototype.name, RangeError.prototype.hasOwnProperty("name"), Object.prototype.toString.call(new Error("x"))]);
t("thrown by runtime", () => { try { (undefined as any).x; } catch (e: any) { return [e.name, e.hasOwnProperty("name"), Object.keys(e)]; } });
t("error assign name", () => { const e = new Error("a"); e.name = "N"; return [String(e), Object.keys(e)]; });
t("aggregate", () => { const e = new AggregateError([1], "m"); return [e.name, e.hasOwnProperty("name"), e.errors]; });
t("error cause", () => { const e = new Error("a", { cause: 1 }); return [(e as any).cause, Object.keys(e)]; });
t("error levels", () => { class A extends Error { code = 1; constructor(m: string, o?: any) { super(m, o); this.name = this.constructor.name; } } class B extends A { constructor() { super("b", { cause: "c" }); } } const b: any = new B(); return [b.name, b.message, b.cause, b.code, Object.keys(b), String(b), b.stack.length > 0, b instanceof A, JSON.stringify(b)]; });
t("error getter name", () => { class A extends Error { get name() { return "G"; } } return [String(new A("x")), Object.getOwnPropertyNames(new A("x")).sort()]; });
t("error spread", () => ({ ...new Error("x") }));
t("error static field", () => { class A extends Error { static lc_name() { return "A"; } name = "Field"; } const a = new A("m"); return [a.name, Object.keys(a)]; });
t("error define", () => { const e = new Error("q"); Object.defineProperty(e, "name", { value: "D" }); return [String(e), Object.keys(e)]; });
t("error assign", () => { const e: any = Object.assign(new Error("q"), { name: "X", code: 5 }); return [String(e), Object.keys(e)]; });
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`error own [["message","stack"],[],"TypeError",false]
error custom ["Mine",["name"],"Mine: m",true]
error sub ["TypeError","m","TypeError: m",false,true]
error proto ["Error","TypeError",true,"[object Error]"]
thrown by runtime ["TypeError",false,[]]
error assign name ["N: a",["name"]]
aggregate ["AggregateError",false,[1]]
error cause [1,[]]
error levels ["B","b","c",1,["code","name"],"B: b",true,true,"{\\"code\\":1,\\"name\\":\\"B\\"}"]
error getter name ["G: x",["message","stack"]]
error spread {}
error static field ["Field",["name"]]
error define ["D: q",[]]
error assign ["X: q",["name","code"]]`.split("\n").sort());
    }, 120000);
  }
});
