import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("Promise.all, race, allSettled and any take any iterable", () => {
  it("accepts the values of a Map, a Set and a generator", async () => {
    const o = await compileAndRun(`
      const m = new Map<string, Promise<number>>([["a", Promise.resolve(1)], ["b", Promise.resolve(2)]]);
      function* gen() { yield Promise.resolve(3); yield 4; }
      (async () => {
        console.log("all", JSON.stringify(await Promise.all(m.values())));
        console.log("all-set", JSON.stringify(await Promise.all(new Set([5, 6]))));
        console.log("all-gen", JSON.stringify(await Promise.all(gen())));
        console.log("race", await Promise.race(m.values()));
        console.log("settled", JSON.stringify(await Promise.allSettled(m.values())));
        console.log("any", await Promise.any(m.values()));
      })();`);
    expect(o.trim().split("\n")).toEqual([
      "all [1,2]", "all-set [5,6]", "all-gen [3,4]", "race 1",
      'settled [{"status":"fulfilled","value":1},{"status":"fulfilled","value":2}]', "any 1",
    ]);
  }, 120000);

  it("still takes arrays", async () => {
    const o = await compileAndRun(`
      (async () => { console.log(JSON.stringify(await Promise.all([Promise.resolve(1), 2]))); })();`);
    expect(o.trim()).toEqual("[1,2]");
  }, 120000);
});
