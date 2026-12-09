import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
class A {
  v = [1, 2];
  _n = 5;
  get size() { return this.v.length; }
  set n(x: number) { this._n = x; }
  get n() { return this._n; }
  static get kind() { return "a"; }
}
class B extends A {
  get size() { return super.size + 100; }
  set n(x: number) { super.n = x * 2; }
  get n() { return super.n + 1; }
  static get kind() { return super.kind + "b"; }
}
class C extends B {
  get size() { const base = super.size; return base + 1000; }
}
function run() {
  const b = new B(); b.n = 4;
  console.log(b.size, b.n, B.kind, new C().size);
}
run();`;

describe("super in getters and setters of a class", () => {
  it("reads and writes the parent's accessor on the same object (native)", async () => {
    expect((await compileAndRun(source)).trim()).toBe("102 9 ab 1102");
  }, 120000);
  it("does the same through the product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe("102 9 ab 1102");
  }, 120000);
});
