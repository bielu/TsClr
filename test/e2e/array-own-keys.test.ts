import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("an array's own keys", () => {
  it("are listed by Object.keys, Object.values, Object.entries and Object.getOwnPropertyNames", async () => {
    const o = await compileAndRun(`
      const a: any = ["x", "y"]; a.extra = 1;
      console.log(Object.keys(a).join(","), JSON.stringify(Object.values(a)), JSON.stringify(Object.entries(a)), Object.getOwnPropertyNames(a).join(","));`);
    expect(o.trim()).toBe('0,1,extra ["x","y",1] [["0","x"],["1","y"],["extra",1]] 0,1,length,extra');
  }, 120000);

  it("are copied by spread into an object and by Object.assign", async () => {
    const o = await compileAndRun(`
      const a = ["p", "q"];
      console.log(JSON.stringify({ ...a }), JSON.stringify(Object.assign({}, a)));`);
    expect(o.trim()).toBe('{"0":"p","1":"q"} {"0":"p","1":"q"}');
  }, 120000);

  it("are frozen by Object.freeze, elements included", async () => {
    const o = await compileAndRun(`
      "use strict";
      const a = Object.freeze(["a", "b"]);
      let threw = false;
      try { (a as any)[0] = "z"; } catch { threw = true; }
      console.log(Object.isFrozen(a), a[0], Object.isFrozen(["a"]), threw || a[0] === "a");`);
    expect(o.trim()).toBe("true a false true");
  }, 120000);
});
