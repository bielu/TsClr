import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("a class declaration that extends an expression, not a name", () => {
  const mixin = `
    function brand(Base: any, k: symbol) {
      class B extends (Base as any) {
        readonly [k] = true;
        constructor(...args: any[]) { super(...args); }
        static [Symbol.hasInstance](obj: any) { return typeof obj === "object" && obj !== null && k in obj; }
      }
      return B;
    }`;
  const src = `${mixin}
    const ns = { brand };
    const a = Symbol("a"), b = Symbol("b");
    class Base extends brand(Error, a) { name = "Base"; }
    class Sub extends ns.brand(Base, b) { name = "Sub"; }
    class Plain { v: number; constructor(v: number) { this.v = v; } }
    class Mixed extends brand(Plain, a) {}
    const s = new Sub("sub");
    console.log(s.name, s.message, s instanceof Error, s instanceof Base, s instanceof Sub, new Mixed(4).v);`;
  const expected = "Sub sub true true true 4";

  it("calls the base constructor and keeps instanceof", async () => {
    expect((await compileAndRun(src)).trim()).toBe(expected);
  }, 120000);

  it("does so after the Babel lowering too", async () => {
    expect((await compileAndRun(src, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});

describe("classes made by a function that is called more than once", () => {
  const cases: Record<string, [string, string]> = {
    "each call keeps its own base": [`
      function mk(Base: any, tag: string) { class B extends Base { constructor(...a: any[]) { super(...a); (this as any).tags = ((this as any).tags ?? "") + tag; } } return B; }
      class P { v = 1; }
      const A1 = mk(P, "a"), A2 = mk(P, "b");
      console.log((new A1() as any).tags, (new A2() as any).tags);`, "a b"],
    "a class made from another one it made": [`
      function mk(Base: any, tag: string) { class B extends Base { constructor(...a: any[]) { super(...a); (this as any).tags = ((this as any).tags ?? "") + tag; } } return B; }
      class P { v = 1; }
      console.log((new (mk(mk(P, "a"), "b"))() as any).tags);`, "ab"],
    "methods reach the right super": [`
      function mk(Base: any, tag: string) { class B extends Base { who() { return tag + super.who(); } } return B; }
      class P { who() { return "p"; } }
      console.log(new (mk(mk(P, "a"), "b"))().who());`, "bap"],
    "class expressions too, with the variables of the function": [`
      function mk(Base: any, tag: string) { return class extends Base { constructor(...a: any[]) { super(...a); (this as any).tags = ((this as any).tags ?? "") + tag; } }; }
      class P { v = 1; }
      console.log((new (mk(mk(P, "a"), "b"))() as any).tags);`, "ab"],
    "super inside an arrow function in a method or a constructor": [`
      class P { who() { return "p"; } constructor(public v = 1) {} }
      function mk() { class C extends P { who() { const f = () => super.who(); return f() + "!"; } constructor() { const g = () => super(); g(); } } return C; }
      const o: any = new (mk())();
      console.log(o.who(), o.v);`, "p! 1"],
    "each call keeps its own computed field name": [`
      function mk(Base: any, k: symbol) {
        class B extends Base { readonly [k] = true; static [Symbol.hasInstance](o: any) { return typeof o === "object" && o !== null && k in o; } }
        return B;
      }
      const a = Symbol("a"), b = Symbol("b");
      class P {}
      const M1 = mk(P, a), M2 = mk(M1, b);
      const o = new M2();
      console.log(o instanceof M1, o instanceof M2, ({}) instanceof M2, a in o, b in o);`, "true true false true true"],
  };
  for (const [name, [source, expected]] of Object.entries(cases)) {
    it(name, async () => {
      expect((await compileAndRun(source)).trim()).toBe(expected);
    }, 120000);
  }
});
