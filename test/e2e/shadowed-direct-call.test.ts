import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("calling a name that is also a module function", () => {
  it("calls the parameter or local that shadows it", async () => {
    const out = await compileAndRun(`
      function e(v) { return "module " + v; }
      function param(e) { return e("param"); }
      function local() { const e = v => "local " + v; return e("x"); }
      function outer(e) { return () => e("captured"); }
      class Q { method(e) { return e("method"); } }
      const own = v => "own " + v;
      console.log(param(own));
      console.log(local());
      console.log(outer(own)());
      console.log(new Q().method(own));
      console.log(e("plain"));
    `, "main.js");
    expect(out.trim()).toBe("own param\nlocal x\nown captured\nown method\nmodule plain");
  }, 120000);

  it("still calls what a module function has been reassigned to", async () => {
    const out = await compileAndRun(`
      function swap() { swap = function () { return "swapped"; }; return swap(); }
      function again() { again = () => "reassigned"; return () => again(); }
      console.log(swap(), again()());
    `, "main.js");
    expect(out.trim()).toBe("swapped reassigned");
  }, 120000);
});
