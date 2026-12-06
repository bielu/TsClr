import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("a catch binding read by a closure", () => {
  it("keeps its value in an arrow function", async () => {
    const output = await compileAndRun(`
      function run() {
        try {
          throw new Error("boom");
        } catch (e) {
          const read = () => (e as Error).message;
          return read();
        }
      }
      console.log(run());
    `);
    expect(output.trim()).toEqual("boom");
  }, 120000);

  it("keeps its value in a callback that runs later", async () => {
    const output = await compileAndRun(`
      function run() {
        const seen: string[] = [];
        for (const label of ["a", "b"]) {
          try {
            throw new Error(label);
          } catch (e) {
            seen.push(String([1].map(() => (e as Error).message)));
          }
        }
        return seen.join(",");
      }
      console.log(run());
    `);
    expect(output.trim()).toEqual("a,b");
  }, 120000);
});
