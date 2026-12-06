import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("String.prototype.match with the g flag", () => {
  it("returns every matching text", async () => {
    const output = await compileAndRun(`
      const found = "6ba7b8109dad".match(/.{2}/g) as string[];
      console.log(found.length, found.join(","));
    `);
    expect(output.trim()).toEqual("6 6b,a7,b8,10,9d,ad");
  }, 120000);

  it("returns null when nothing matches, and starts over on the next call", async () => {
    const output = await compileAndRun(`
      const re = /a/g;
      console.log("xyz".match(re), ("aXa".match(re) as string[]).length, ("aXa".match(re) as string[]).length, re.lastIndex);
    `);
    expect(output.trim()).toEqual("null 2 2 0");
  }, 120000);

  it("still returns the groups and index without the g flag", async () => {
    const output = await compileAndRun(`
      const m = "key=value".match(/(\\w+)=(\\w+)/) as RegExpMatchArray;
      console.log(m.length, m[1], m[2], m.index);
    `);
    expect(output.trim()).toEqual("3 key value 0");
  }, 120000);
});
