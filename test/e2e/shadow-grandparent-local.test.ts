import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("a name that is both a module variable and an outer function's local", () => {
  it("means the local in functions nested more than one level down", async () => {
    const out = await compileAndRun(`
      let n = 0;
      let t = 0;
      function count() { return n++ + t; }
      function outer(n, t) {
        return function () {
          function inner(v) { n(v, t); }
          inner("param");
          [1].forEach(() => [2].forEach(() => n("arrow", t)));
        };
      }
      function local() {
        const n = "local";
        return () => () => n;
      }
      outer((a, b) => console.log(a, b), 2)();
      console.log(local()()(), count());
    `, "main.js");
    expect(out.trim()).toBe("param 2\narrow 2\nlocal 0");
  }, 120000);

  it("means the local in functions passed to new", async () => {
    const out = await compileAndRun(`
      let n = 0;
      function count() { return n++; }
      function constructed(n) {
        return () => new Promise(function (resolve) { resolve(n); });
      }
      console.log(count());
      constructed("new")().then(v => console.log(v));
    `, "main.js");
    expect(out.trim()).toBe("<template> 0\nnew");
  }, 120000);
});
