import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("code point escapes in a unicode regular expression", () => {
  it("matches the code point, also inside a class range", async () => {
    const out = await compileAndRun(`
      const wide = /^[a-z\\u{00a1}-\\u{ffff}]+$/u;
      console.log(wide.test("aé"), wide.test("a1"), new RegExp("^\\\\u{41}$", "u").test("A"));
    `);
    expect(out.trim()).toBe("true false true");
  }, 120000);
});
