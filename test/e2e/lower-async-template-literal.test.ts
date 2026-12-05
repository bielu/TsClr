import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("lowering a function with a template literal", () => {
  it("still lowers the file, so for await works on a custom iterator", async () => {
    const out = await compileAndRun(`
      class Two { n = 0; async next() { return { done: this.n >= 2, value: this.n++ }; } [Symbol.asyncIterator]() { return this; } }
      async function main() {
        for await (const v of new Two()) console.log(\`got \${v} \${await "ok"}\`);
      }
      main();
    `, "main.mjs", {}, { lowerAsync: true });
    expect(out.trim()).toBe("got 0 ok\ngot 1 ok");
  }, 120000);
});
