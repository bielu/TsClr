import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("escape and unescape", () => {
  it("escape writes %XX below 256 and %uXXXX above, and keeps the unreserved characters", async () => {
    const output = await compileAndRun(`
      console.log(escape("a b+c/ä€"));
    `);
    expect(output.trim()).toEqual("a%20b+c/%E4%u20AC");
  }, 120000);

  it("unescape reads %XX and %uXXXX, and leaves a bad escape alone", async () => {
    const output = await compileAndRun(`
      console.log(unescape("a%20b%E4%u20AC%zz%4"));
    `);
    expect(output.trim()).toEqual("a bä€%zz%4");
  }, 120000);
});
