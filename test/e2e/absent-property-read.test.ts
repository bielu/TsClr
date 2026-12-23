import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// A cached read of a property that no object on the way has gives undefined at once when all of them are ordinary objects;
// a getter added to a prototype later, a global getter that gives undefined (it runs once) and a global that does not exist still behave as in Node. (A proxy as a prototype is
// not asked for an inherited property: seen, not fixed.)
describe("a property that is not there", () => {
  it("reads as undefined, and as the getter when there is one", async () => {
    const out = await compileAndRun(String.raw`
      var out = [];
      function read(o) { return o.missing; }
      function call(o) { try { return o.nope(); } catch (e) { return e.constructor.name; } }
      var plain = { a: 1 };
      out.push(read(plain), read(plain), call(plain));
      var bare = Object.create(null);
      out.push(read(bare));
      var child = Object.create({ base: 1 });
      out.push(read(child));
      Object.defineProperty(Object.prototype, "missing", { get: function () { return "from getter"; }, configurable: true });
      out.push(read(plain), read(bare), read(child));
      delete Object.prototype.missing;
      out.push(read(plain));
      out.push(typeof notDeclaredAnywhere);
      try { notDeclaredAnywhere; out.push("no error"); } catch (e) { out.push(e.constructor.name); }
      globalThis.laterGlobal = undefined;
      try { out.push(String(laterGlobal)); } catch (e) { out.push(e.constructor.name); }
      var arr = [1];
      out.push(read(arr), typeof arr.nothere, read(function () {}), read("str"));
      console.log(out.join(","));
      var reads = 0;
      Object.defineProperty(globalThis, "undefinedByGetter", { get: function () { reads++; return undefined; }, configurable: true });
      var seen = undefinedByGetter;
      console.log("getter", reads, String(seen));
    `, "absent.js");
    expect(out.replace(/\r/g, "").trim()).toBe(",,TypeError,,,from getter,,from getter,,undefined,ReferenceError,undefined,,undefined,,\ngetter 1 undefined");
  }, 120000);
});
