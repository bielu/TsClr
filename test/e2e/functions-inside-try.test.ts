import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("function declarations inside try and for-of", () => {
  it("can be declared and call each other", async () => {
    const output = await compileAndRun(`
      function outer(value: number) {
        const seen: string[] = [];
        try {
          function first(s: number) { return s + 1; }
          function second(v: number) { return first(v) * 2; }
          seen.push(String(second(value)));
          throw new Error("x");
        } catch (e) {
          function third() { return "caught"; }
          seen.push(third());
        } finally {
          function fourth() { return "finally"; }
          seen.push(fourth());
        }
        for (const item of [1, 2]) {
          function twice() { return item * 2; }
          seen.push(String(twice()));
        }
        return seen.join(" ");
      }
      console.log(outer(1));
    `);
    expect(output.trim()).toEqual("4 caught finally 2 4");
  }, 120000);
});
