import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The arguments object of a strict function keeps the array of arguments until something treats it as another object: reads of
// its length and elements, then writes, key lists, descriptors, spreads and other names, give what Node gives.
describe("strict arguments object", () => {
  it("reads, writes and lists as in Node", async () => {
    const out = await compileAndRun(String.raw`
      "use strict";
      var out = [];
      function f() {
        out.push(arguments.length, arguments[0], arguments[1], arguments[5], arguments["1"], arguments[-1], arguments[1.5]);
        return arguments;
      }
      var a = f("x", "y", "z");
      out.push(Object.keys(a).join("|"), JSON.stringify(a), [...a].join("|"), Array.prototype.slice.call(a, 1).join("|"));
      function g() { arguments[0] = "changed"; arguments[7] = "new"; return [arguments[0], arguments.length, arguments[7], Object.keys(arguments).join("|")]; }
      out.push(g("a", "b").join(","));
      function h() { try { return arguments.callee; } catch (e) { return e.constructor.name; } }
      out.push(h());
      function d() { var desc = Object.getOwnPropertyDescriptor(arguments, "length"); return [desc.value, desc.enumerable, desc.writable, "0" in arguments, "3" in arguments, arguments.hasOwnProperty("1")].join(","); }
      out.push(d(1, 2));
      function n() { var s = 0; for (var i = 0; i < arguments.length; i++) s += arguments[i]; return s; }
      out.push(n(1, 2, 3, 4));
      function e() { return typeof arguments + " " + Array.isArray(arguments) + " " + (arguments instanceof Object); }
      out.push(e());
      console.log(out.join(","));
    `, "main.ts", {}, { lowerAsync: true });
    expect(out.replace(/\r/g, "").trim()).toBe("3,x,y,,y,,,0|1|2,{\"0\":\"x\",\"1\":\"y\",\"2\":\"z\"},x|y|z,y|z,changed,2,new,0|1|7,TypeError,2,false,true,true,false,true,10,object false true");
  }, 120000);

  it("is not changed by later writes to the parameters or the array it came from", async () => {
    const out = await compileAndRun(String.raw`
      "use strict";
      var out = [];
      function p(a) { a = 9; return arguments[0]; }
      out.push(p(1));
      function q(a) { var g = function () { a = 8; }; g(); return [a, arguments[0]].join("/"); }
      out.push(q(1));
      var arr = [1, 2];
      function r() { arr[0] = 7; return arguments[0]; }
      out.push(r.apply(null, arr));
      function s() { var x = arguments; return function () { return x[0] + x.length; }; }
      out.push(s("k", 2)());
      function t() { var x = arguments; x[0] = "w"; return x[0] + arguments[0]; }
      out.push(t("v"));
      console.log(out.join(","));
    `, "main.ts", {}, { lowerAsync: true });
    expect(out.replace(/\r/g, "").trim()).toBe("1,8/1,1,k2,ww");
  }, 120000);
});
