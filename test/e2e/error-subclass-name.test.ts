import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
class A extends Error { name = "A"; }
class B extends A { constructor(m: string) { super(m); this.name = "B"; } }
class C extends Error {}
function run() {
  const a = new A("x"), b = new B("y"), c = new C("z");
  function F() {}
  F.prototype = Object.create(Error.prototype);
  (F.prototype as any).name = "F";
  const d = Object.getOwnPropertyDescriptor(Error.prototype, "name") as any;
  console.log(a.name, String(a), b.name, String(b), c.name, String(c), (new F() as any).name,
    d.writable, d.enumerable, Error.prototype.message === "", String(new TypeError("t")), Error.prototype.toString.call({ name: "N", message: "m" }));
}
run();`;
const expected = "A A: x B B: y Error Error: z F true false true TypeError: t N: m";

describe("an error and the classes that extend it", () => {
  it("has name and message on its prototype as writable data properties, and a toString that reads them from this (native)", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("does the same through the product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});

describe("the own properties of an error", () => {
  it("name, message and stack are not enumerable, and a class that extends Error still gets them", async () => {
    const o = await compileAndRun(`
      class K extends Error { code = 7; }
      function run() {
        const e = new K("boom"), p = new Error("plain");
        console.log(JSON.stringify(Object.keys(e)), JSON.stringify(p), e.message, e instanceof K, typeof e.stack);
      }
      run();`);
    expect(o.trim()).toBe('["code"] {} boom true string');
  }, 120000);
});
