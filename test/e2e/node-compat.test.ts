/**
 * Tests for Node.js compatibility layer (TsClr.Node).
 * These tests verify that Node.js built-in modules work when
 * the NodeBindingProvider is registered.
 *
 * NOTE: These tests require the TsClr.Node.dll to be available
 * alongside TsClr.Runtime.dll. For now, we test the runtime-level
 * features (process, Buffer, timers) which are always available,
 * and skip the module-level features (fs, path) which need the
 * binding provider.
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("Node.js global: setTimeout/setInterval (via event loop)", () => {
  it("setTimeout works", async () => {
    const o = await compileAndRun(`
      let done = false;
      setTimeout(() => {
        done = true;
        console.log("timer fired");
      }, 10);
    `);
    expect(o.trim()).toBe("timer fired");
  });

  it("setInterval fires multiple times", async () => {
    const o = await compileAndRun(`
      let count = 0;
      const id = setInterval(() => {
        count++;
        console.log("tick " + count);
        if (count >= 3) clearInterval(id);
      }, 10);
    `);
    expect(o.trim()).toBe("tick 1\ntick 2\ntick 3");
  });
});

describe("Node.js global: queueMicrotask", () => {
  it("runs before setTimeout", async () => {
    const o = await compileAndRun(`
      const order: string[] = [];
      setTimeout(() => order.push("macro"), 0);
      queueMicrotask(() => order.push("micro"));
      order.push("sync");
      setTimeout(() => console.log(order.join(",")), 50);
    `);
    expect(o.trim()).toBe("sync,micro,macro");
  });
});

describe("Node.js: async patterns", () => {
  it("async/await with setTimeout delay", async () => {
    const o = await compileAndRun(`
      function delay(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
      }
      async function main() {
        console.log("start");
        await delay(10);
        console.log("end");
      }
      main();
    `);
    expect(o.trim()).toBe("start\nend");
  });

  it.skip("Promise.race with timeout (await of race needs microtask pump)", async () => {
    const o = await compileAndRun(`
      function delay(ms: number, value: string): Promise<string> {
        return new Promise(resolve => setTimeout(() => resolve(value), ms));
      }
      async function main() {
        const result = await Promise.race([
          delay(10, "fast"),
          delay(100, "slow"),
        ]);
        console.log(result);
      }
      main();
    `);
    expect(o.trim()).toBe("fast");
  });
});
