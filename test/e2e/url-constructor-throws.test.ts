import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
function run() {
  const out: string[] = [];
  for (const text of ["not a url", "http://", "https://example.com/a?b=1"]) {
    try { out.push(new URL(text).pathname); }
    catch (e: any) { out.push((e instanceof TypeError) + ":" + e.name); }
  }
  console.log(out.join(" | "));
}
run();`;
const expected = "true:TypeError | true:TypeError | /a";

describe("new URL with a text that is not a URL", () => {
  it("throws a TypeError the script can catch", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("does the same through the product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
