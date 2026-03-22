/**
 * Node.js timers compatibility tests.
 * Reference: https://nodejs.org/api/timers.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("timers", () => {
  // ─── setTimeout ─────────────────────────────────────────────────────

  describe("setTimeout()", () => {
    it("fires callback after delay", async () => {
      const o = await compileAndRun(`
        setTimeout(() => {
          console.log("timeout fired");
        }, 10);
      `);
      expect(o.trim()).toBe("timeout fired");
    });

    it("passes arguments to callback", async () => {
      const o = await compileAndRun(`
        setTimeout((a: string, b: number) => {
          console.log(a + " " + b);
        }, 10, "hello", 42);
      `);
      expect(o.trim()).toBe("hello 42");
    });
  });

  // ─── clearTimeout ──────────────────────────────────────────────────

  describe("clearTimeout()", () => {
    it("cancels a pending timeout", async () => {
      const o = await compileAndRun(`
        const id = setTimeout(() => {
          console.log("should not fire");
        }, 50);
        clearTimeout(id);
        setTimeout(() => {
          console.log("only this fires");
        }, 100);
      `);
      expect(o.trim()).toBe("only this fires");
    });
  });

  // ─── setInterval / clearInterval ───────────────────────────────────

  describe("setInterval()", () => {
    it("fires repeatedly until cleared", async () => {
      const o = await compileAndRun(`
        let count = 0;
        const id = setInterval(() => {
          count++;
          if (count >= 3) {
            clearInterval(id);
            console.log("count: " + count);
          }
        }, 10);
      `);
      expect(o.trim()).toBe("count: 3");
    });
  });

  describe("clearInterval()", () => {
    it("stops interval from firing", async () => {
      const o = await compileAndRun(`
        let count = 0;
        const id = setInterval(() => { count++; }, 10);
        clearInterval(id);
        setTimeout(() => {
          console.log(count);
        }, 100);
      `);
      expect(o.trim()).toBe("0");
    });
  });

  // ─── setImmediate ──────────────────────────────────────────────────

  describe("setImmediate()", () => {
    it("fires callback", async () => {
      const o = await compileAndRun(`
        setImmediate(() => {
          console.log("immediate fired");
        });
      `);
      expect(o.trim()).toBe("immediate fired");
    });
  });

  // ─── queueMicrotask ────────────────────────────────────────────────

  describe("queueMicrotask()", () => {
    it("fires microtask callback", async () => {
      const o = await compileAndRun(`
        queueMicrotask(() => {
          console.log("microtask fired");
        });
      `);
      expect(o.trim()).toBe("microtask fired");
    });

    it("microtask fires before setTimeout", async () => {
      const o = await compileAndRun(`
        const order: string[] = [];
        setTimeout(() => {
          order.push("timeout");
          console.log(order.join(","));
        }, 0);
        queueMicrotask(() => {
          order.push("microtask");
        });
      `);
      expect(o.trim()).toBe("microtask,timeout");
    });
  });
});
