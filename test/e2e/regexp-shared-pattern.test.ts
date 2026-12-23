import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The .NET regex of a pattern and its flags is made once and shared; each RegExp is still its own object with its own
// lastIndex, and the flags still make a difference. (A \\u{...} escape in a pattern with the u flag is not translated for
// .NET: seen, not fixed.)
describe("RegExp objects of the same pattern", () => {
  it("keep their own state, as in Node", async () => {
    const out = await compileAndRun(String.raw`
      var out = [];
      function make() { return /a(\d)/g; }
      var r1 = make(), r2 = make();
      out.push(r1 === r2, r1.exec("a1a2")[1], r1.lastIndex, r2.lastIndex, r1.exec("a1a2")[1], r2.exec("a1a2")[1]);
      r1.lastIndex = 0;
      out.push(r1.test("xa3"), r1.lastIndex, r2.lastIndex);
      var i1 = new RegExp("ab", "i"), c1 = new RegExp("ab");
      out.push(i1.test("AB"), c1.test("AB"), new RegExp("ab", "i").test("aB"), new RegExp("ab").test("aB"));
      for (var k = 0; k < 3; k++) out.push("x-y-z".replace(/-/g, "+"), "aabb".match(/.{2}/g).join("|"));
      out.push(/a.b/s.test("a\nb"), /a.b/.test("a\nb"), /^b/m.test("a\nb"), /^b/.test("a\nb"));
      var y = /a/y; y.lastIndex = 1; out.push(y.test("ba"), y.lastIndex);
      out.push(String(/x/gi), /x/gi.flags, /x/g.source);
      console.log(out.join(","));
    `, "regexps.js");
    expect(out.replace(/\r/g, "").trim()).toBe(String.raw`false,1,2,0,2,1,true,3,2,true,false,true,false,x+y+z,aa|bb,x+y+z,aa|bb,x+y+z,aa|bb,true,false,true,false,true,2,/x/gi,gi,x`);
  }, 120000);
});
