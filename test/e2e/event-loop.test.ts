import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("Event Loop: setTimeout", () => {
  it("setTimeout fires callback after delay", async () => {
    const o = await compileAndRun(`
      console.log("before");
      setTimeout(() => console.log("timer"), 10);
      console.log("after");
    `);
    expect(o.trim()).toBe("before\nafter\ntimer");
  });

  it("setTimeout with 0 delay runs after current code", async () => {
    const o = await compileAndRun(`
      setTimeout(() => console.log("timeout"), 0);
      console.log("sync");
    `);
    expect(o.trim()).toBe("sync\ntimeout");
  });

  it("multiple timeouts in order", async () => {
    const o = await compileAndRun(`
      setTimeout(() => console.log("first"), 10);
      setTimeout(() => console.log("second"), 20);
      setTimeout(() => console.log("third"), 30);
    `);
    expect(o.trim()).toBe("first\nsecond\nthird");
  });

  it("clearTimeout cancels", async () => {
    const o = await compileAndRun(`
      const id = setTimeout(() => console.log("should not print"), 10);
      clearTimeout(id);
      setTimeout(() => console.log("done"), 20);
    `);
    expect(o.trim()).toBe("done");
  });
});

describe("Event Loop: queueMicrotask", () => {
  it("microtask runs before macrotask", async () => {
    const o = await compileAndRun(`
      setTimeout(() => console.log("macro"), 0);
      queueMicrotask(() => console.log("micro"));
      console.log("sync");
    `);
    expect(o.trim()).toBe("sync\nmicro\nmacro");
  });
});

describe("Event Loop: Promise.then with event loop", () => {
  it("promise then runs as microtask", async () => {
    const o = await compileAndRun(`
      setTimeout(() => console.log("timeout"), 0);
      Promise.resolve("hello").then(v => console.log(v));
      console.log("sync");
    `);
    expect(o.trim()).toBe("sync\nhello\ntimeout");
  });

  it.skip("Promise.all with resolved values (await of Promise.all needs microtask pump)", async () => {
    const o = await compileAndRun(`
      async function main() {
        const results = await Promise.all([
          Promise.resolve(1),
          Promise.resolve(2),
          Promise.resolve(3),
        ]);
        console.log(results[0] + results[1] + results[2]);
      }
      main();
    `);
    expect(o.trim()).toBe("6");
  });
});

describe("Event Loop: async/await with real event loop", () => {
  it("async function with setTimeout", async () => {
    const o = await compileAndRun(`
      function delay(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
      }
      async function main() {
        console.log("start");
        await delay(10);
        console.log("after delay");
      }
      main();
    `);
    expect(o.trim()).toBe("start\nafter delay");
  });
});
