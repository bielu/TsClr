import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";
describe("a default parameter value that reads a variable of an outer function", () => {
  it("A: function expression", async () => {
    const o = await compileAndRun(`
      function outer() { var self = { opts: 5 }; return function inner(model: number, r = self.opts) { return model + r; }; }
      console.log(outer()(1));`);
    expect(o.trim()).toEqual("6");
  }, 120000);
  it("B: function expression passed to a call", async () => {
    const o = await compileAndRun(`
      function wrap(f: (a: number) => number) { return f; }
      class C { opts = { n: 5 }; make() { var self = this; return wrap(function inner(model: number, r = self.opts.n) { return model + r; }); } }
      console.log(new C().make()(1));`);
    expect(o.trim()).toEqual("6");
  }, 120000);
  it("C: arrow function", async () => {
    const o = await compileAndRun(`
      function outer() { var self = { opts: 5 }; return (model: number, r = self.opts) => model + r; }
      console.log(outer()(1));`);
    expect(o.trim()).toEqual("6");
  }, 120000);
  it("D: default read after the variable is assigned later", async () => {
    const o = await compileAndRun(`
      function outer() { var self: any; const f = function inner(model: number, r = self.n) { return model + r; }; self = { n: 5 }; return f; }
      console.log(outer()(1));`);
    expect(o.trim()).toEqual("6");
  }, 120000);
});
