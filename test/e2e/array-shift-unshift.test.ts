import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("array methods that were missing", () => {
  it("shift and unshift work from the front", async () => {
    const out = await compileAndRun(`
      const items = [2, 3];
      console.log(items.unshift(0, 1), items.join());
      console.log(items.shift(), items.join(), items.length);
      console.log(String([].shift()));
    `);
    expect(out.trim()).toBe("4 0,1,2,3\n0 1,2,3 3\nundefined");
  }, 120000);

  it("findLast and findLastIndex search from the end", async () => {
    const out = await compileAndRun(`
      const items = [1, 2, 3, 4];
      console.log(items.findLast(n => n % 2 === 1), items.findLastIndex(n => n % 2 === 1));
      console.log(String(items.findLast(n => n > 9)), items.findLastIndex(n => n > 9));
    `);
    expect(out.trim()).toBe("3 2\nundefined -1");
  }, 120000);
});
