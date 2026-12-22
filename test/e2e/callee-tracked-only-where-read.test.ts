import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Only a function that reads the function that runs keeps track of it: one with an arguments object outside strict mode (its
// callee), and a generator function. Calls of other functions in between must not change what such a function sees.
describe("arguments.callee", () => {
  it("is its own function when other calls do not keep track", async () => {
    const out = await compileAndRun(String.raw`
      var out = [];
      function plain() { return 1; }
      function outer(a) { plain(); var self = arguments.callee; plain(); return self === outer; }
      out.push(outer(1));
      var expr = function named() { return [plain(), arguments.callee === named].join(); };
      out.push(expr());
      function wraps() { function nested() { return arguments.callee === nested; } plain(); return [nested(), arguments.callee === wraps].join(); }
      out.push(wraps());
      var obj = { m: function () { return arguments.callee === obj.m; }, n() { return typeof arguments.callee; } };
      out.push(obj.m(), obj.n());
      function viaCall() { return arguments.callee === viaCall; }
      out.push(viaCall.call(null), viaCall.apply(null, [1]), [1].map(function () { return arguments.callee.length; }).join());
      function mapped(a) { a = 2; arguments.callee.seen = arguments[0]; return mapped.seen; }
      out.push(mapped(1));
      console.log(out.join("\n"));
    `, "sloppy.js");
    expect(out.replace(/\r/g, "").trim()).toBe(String.raw`
true
1,true
true,true
true
function
true
true
0
2`.trim());
  }, 120000);
});
