import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("AsyncLocalStorage with --lower-async", () => {
  it("keeps the store across await", async () => {
    const out = await compileAndRun(`
      import { AsyncLocalStorage } from "node:async_hooks";
      const als = new AsyncLocalStorage();
      const seen: string[] = [];
      const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
      async function work(ms: number) {
        await pause(ms);
        seen.push(String(als.getStore()));
        await pause(ms);
        seen.push(String(als.getStore()));
      }
      Promise.all([als.run("a", () => work(10)), als.run("b", () => work(15))])
        .then(() => console.log(seen.sort().join(), String(als.getStore())));
    `, "test.ts", {}, { lowerAsync: true });
    expect(out.trim()).toBe("a,a,b,b undefined");
  }, 120000);
});
