import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("a default that reads an earlier parameter", () => {
  it("sees it when an inner function captures it too", async () => {
    const out = await compileAndRun(`
      const make = (kind: any, label: any = "not " + kind.name) => (x: any) => x instanceof kind ? "yes" : label;
      function plain(kind: any, label: any = kind.name) { return () => kind.name + label; }
      console.log(make(Error)(1), make(Error)(new Error("a")), plain(RangeError)());
    `);
    expect(out.trim()).toBe("not Error yes RangeErrorRangeError");
  }, 120000);
});
