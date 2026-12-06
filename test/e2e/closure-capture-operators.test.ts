import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// A variable that only a closure reads must be kept in the closure environment, whatever
// operator the closure sits under. Each case reads a parameter in a function two levels down.
const run = (body: string) => compileAndRun(`
  function w(f: (c: any) => any): any { return f({ n: 0 }); }
  function g(cp: any): any { return w(function (c: any) { return ${body}; }); }
  console.log(g({ v: 2, ctor: Object }));`);

describe("a parameter read only by a closure under an operator", () => {
  it("under !", async () => {
    expect((await run("!(() => cp.v === 1)()")).trim()).toEqual("true");
  }, 120000);

  it("under unary minus", async () => {
    expect((await run("-(() => cp.v)()")).trim()).toEqual("-2");
  }, 120000);

  it("under typeof", async () => {
    expect((await run("typeof (() => cp.v)()")).trim()).toEqual("number");
  }, 120000);

  it("in a template literal", async () => {
    expect((await run("`v=${(() => cp.v)()}`")).trim()).toEqual("v=2");
  }, 120000);

  it("in a spread argument", async () => {
    expect((await run("Math.max(...(() => [cp.v, 1])())")).trim()).toEqual("2");
  }, 120000);

  it("on the right of instanceof", async () => {
    expect((await run("({}) instanceof (() => cp.ctor)()")).trim()).toEqual("true");
  }, 120000);
});
