import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("a local that shares its name with a module function", () => {
  const src = `
    function d(e: any) { return e; }
    class K {}
    function make() {
      let d: any, K: any, f = new Promise((e: any) => { d = e; K = e; });
      return typeof d + "," + typeof K;
    }
    console.log(make());`;

  it("sees the writes a closure makes to it", async () => {
    const o = await compileAndRun(src);
    expect(o.trim()).toBe("function,function");
  }, 120000);

  it("does so after the Babel lowering too", async () => {
    const o = await compileAndRun(src, "test.ts", {}, { lowerAsync: true });
    expect(o.trim()).toBe("function,function");
  }, 120000);

  it("does so inside a class constructor, as the web-streams polyfill writes it", async () => {
    const o = await compileAndRun(`
      function d(e: any) { return e; }
      class T { constructor(e: any = {}) { let o = 1, d: any, f = new Promise((e: any) => { d = e; }); console.log(typeof d); } }
      new T();`);
    expect(o.trim()).toBe("function");
  }, 120000);
});
