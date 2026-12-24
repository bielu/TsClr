import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// f.call(thisArg, ...) calls f at once when the method found is Function.prototype.call; an own call, a replaced
// Function.prototype.call, a bound function, a built-in and a missing method behave as in Node.
describe("f.call(...)", () => {
  it("calls as Node does", async () => {
    const out = await compileAndRun(String.raw`
      "use strict";
      var out = [];
      function f(a, b) { return [this && this.n, a, b].join("/"); }
      var o = { n: "o" };
      out.push(f.call(o, 1, 2), f.call(o), f.call(o, 1), f.call(undefined, 3));
      var fake = { call: function (t, a) { return "own call " + a; } };
      out.push(fake.call(o, 9));
      var g = function () { return "g"; }; g.call = function () { return "replaced"; };
      out.push(g.call(o));
      var bound = f.bind({ n: "b" });
      out.push(bound.call(o, 4, 5));
      var saved = Function.prototype.call;
      Function.prototype.call = function () { return "patched"; };
      out.push(f.call(o, 1));
      Function.prototype.call = saved;
      out.push(f.call(o, 6, 7));
      try { ({}).x.call(o); } catch (e) { out.push(e.constructor.name); }
      try { var nf = { call: 5 }; nf.call(o); } catch (e) { out.push(e.constructor.name); }
      out.push(Math.max.call(null, 3, 8, 2));
      console.log(out.join(","));
    `, "main.ts", {}, { lowerAsync: true });
    expect(out.replace(/\r/g, "").trim()).toBe("o/1/2,o//,o/1/,/3/,own call 9,replaced,b/4/5,patched,o/6/7,TypeError,TypeError,8");
  }, 120000);
});
