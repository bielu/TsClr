import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// A method of an object that surely has no property of its name is looked for on the prototype at once. Own methods,
// methods added or deleted later, a getter on the prototype, classes and objects without a prototype still behave as in Node.
describe("a method call", () => {
  it("finds the method where Node does", async () => {
    const out = await compileAndRun(String.raw`
      var out = [];
      function callHi(o) { try { return o.hi(); } catch (e) { return e.constructor.name; } }
      var proto = { hi: function () { return "proto " + (this === obj); } };
      var obj = Object.create(proto);
      obj.x = 1;
      out.push(callHi(obj), callHi(obj));
      obj.hi = function () { return "own"; };
      out.push(callHi(obj));
      delete obj.hi;
      out.push(callHi(obj));
      var empty = Object.create(proto);
      out.push(callHi(empty).slice(0, 5));
      out.push(callHi(Object.create(null)), callHi({}), callHi({ a: 1 }));
      var withGetter = Object.create(Object.defineProperty({}, "hi", { get: function () { var self = this; return function () { return "getter " + (self === withGetter); }; } }));
      withGetter.y = 2;
      out.push(callHi(withGetter));
      class A { hi() { return "class " + this.n; } }
      class B extends A { constructor() { super(); this.n = 7; } }
      var b = new B();
      out.push(callHi(b));
      b.hi = function () { return "instance"; };
      out.push(callHi(b));
      out.push(({ k: 1 }).toString(), [1, 2].join("-"), "ab".toUpperCase(), (5).toFixed(1));
      var fn = function () {}; fn.hi = function () { return "fn"; };
      out.push(callHi(fn));
      console.log(out.join(","));
    `, "methods.js");
    expect(out.replace(/\r/g, "").trim()).toBe("proto true,proto true,own,proto true,proto,TypeError,TypeError,TypeError,getter true,class 7,instance,[object Object],1-2,AB,5.0,fn");
  }, 120000);
});
