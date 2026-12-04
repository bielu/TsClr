import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("lowerAsync in class methods", () => {
  it("runs a nested async generator that uses a parameter", async () => {
    const output = await compileAndRun(`
      class R {
        stream(input: any) {
          async function* generator() { yield input; }
          return generator();
        }
      }
      async function main() {
        for await (const v of new R().stream("value")) console.log(v);
        console.log("end");
      }
      main();
    `, "test.ts", {}, { lowerAsync: true });
    expect(output.trim().split(/\s+/)).toEqual(["value", "end"]);
  }, 120000);
});
