import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("AsyncLocalStorage", () => {
  it("carries the store into work queued inside run(), and only there", async () => {
    const out = await compileAndRun(`
      import { AsyncLocalStorage } from "node:async_hooks";
      const als = new AsyncLocalStorage();
      const seen: string[] = [];
      als.run("a", () => setTimeout(() => seen.push(String(als.getStore())), 10));
      als.run("b", () => Promise.resolve().then(() => seen.push(String(als.getStore()))));
      als.run("c", () => queueMicrotask(() => seen.push(String(als.getStore()))));
      seen.push(String(als.getStore()));
      setTimeout(() => console.log(seen.join()), 30);
    `);
    expect(out.trim()).toBe("undefined,b,c,a");
  }, 120000);

  it("restores the outer store after a nested run, also when it throws", async () => {
    const out = await compileAndRun(`
      import { AsyncLocalStorage } from "node:async_hooks";
      const als = new AsyncLocalStorage();
      const seen: string[] = [];
      const read = () => seen.push(String(als.getStore()));
      const value = als.run(1, () => {
        als.run(2, read);
        read();
        try { als.run(3, () => { throw new Error("no"); }); } catch (e) {}
        read();
        als.exit(read);
        return "returned";
      });
      read();
      als.enterWith(4);
      read();
      console.log(seen.join(), value);
    `);
    expect(out.trim()).toBe("2,1,1,undefined,undefined,4 returned");
  }, 120000);
});
