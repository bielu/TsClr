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
});
