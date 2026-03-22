/**
 * Node.js events module compatibility tests.
 * Reference: https://nodejs.org/api/events.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("events", () => {
  // ─── Constructor ────────────────────────────────────────────────────

  describe("EventEmitter constructor", () => {
    it("creates an EventEmitter instance", async () => {
      const o = await compileAndRun(`
        import { EventEmitter } from "events";
        const ee = new EventEmitter();
        console.log(typeof ee);
        console.log(typeof ee.on);
      `);
      expect(o.trim()).toBe("object\nfunction");
    });
  });

  // ─── on/emit ────────────────────────────────────────────────────────

  describe("on/emit", () => {
    it("fires handler on emit", async () => {
      const o = await compileAndRun(`
        import { EventEmitter } from "events";
        const ee = new EventEmitter();
        ee.on("greet", (name: string) => {
          console.log("hello " + name);
        });
        ee.emit("greet", "world");
      `);
      expect(o.trim()).toBe("hello world");
    });
  });

  // ─── once ───────────────────────────────────────────────────────────

  describe("once()", () => {
    it("fires only once", async () => {
      const o = await compileAndRun(`
        import { EventEmitter } from "events";
        const ee = new EventEmitter();
        let count = 0;
        ee.once("ping", () => { count++; });
        ee.emit("ping");
        ee.emit("ping");
        console.log(count);
      `);
      expect(o.trim()).toBe("1");
    });
  });

  // ─── off / removeListener ──────────────────────────────────────────

  describe("off/removeListener", () => {
    it("removes a specific listener", async () => {
      const o = await compileAndRun(`
        import { EventEmitter } from "events";
        const ee = new EventEmitter();
        let count = 0;
        const handler = () => { count++; };
        ee.on("tick", handler);
        ee.emit("tick");
        ee.off("tick", handler);
        ee.emit("tick");
        console.log(count);
      `);
      expect(o.trim()).toBe("1");
    });
  });

  // ─── removeAllListeners ────────────────────────────────────────────

  describe("removeAllListeners()", () => {
    it("removes all listeners for an event", async () => {
      const o = await compileAndRun(`
        import { EventEmitter } from "events";
        const ee = new EventEmitter();
        ee.on("a", () => {});
        ee.on("a", () => {});
        ee.removeAllListeners("a");
        console.log(ee.listenerCount("a"));
      `);
      expect(o.trim()).toBe("0");
    });
  });

  // ─── prependListener ───────────────────────────────────────────────

  describe("prependListener()", () => {
    it("adds listener to front", async () => {
      const o = await compileAndRun(`
        import { EventEmitter } from "events";
        const ee = new EventEmitter();
        const order: number[] = [];
        ee.on("x", () => { order.push(1); });
        ee.prependListener("x", () => { order.push(0); });
        ee.emit("x");
        console.log(order.join(","));
      `);
      expect(o.trim()).toBe("0,1");
    });
  });

  // ─── listenerCount ─────────────────────────────────────────────────

  describe("listenerCount()", () => {
    it("returns correct count", async () => {
      const o = await compileAndRun(`
        import { EventEmitter } from "events";
        const ee = new EventEmitter();
        ee.on("a", () => {});
        ee.on("a", () => {});
        ee.on("b", () => {});
        console.log(ee.listenerCount("a"));
        console.log(ee.listenerCount("b"));
        console.log(ee.listenerCount("c"));
      `);
      expect(o.trim()).toBe("2\n1\n0");
    });
  });

  // ─── eventNames ────────────────────────────────────────────────────

  describe("eventNames()", () => {
    it("returns registered event names", async () => {
      const o = await compileAndRun(`
        import { EventEmitter } from "events";
        const ee = new EventEmitter();
        ee.on("foo", () => {});
        ee.on("bar", () => {});
        const names = ee.eventNames();
        console.log(names.includes("foo"));
        console.log(names.includes("bar"));
      `);
      expect(o.trim()).toBe("true\ntrue");
    });
  });

  // ─── setMaxListeners / getMaxListeners ─────────────────────────────

  describe("setMaxListeners / getMaxListeners", () => {
    it("sets and gets max listeners", async () => {
      const o = await compileAndRun(`
        import { EventEmitter } from "events";
        const ee = new EventEmitter();
        ee.setMaxListeners(20);
        console.log(ee.getMaxListeners());
      `);
      expect(o.trim()).toBe("20");
    });
  });

  // ─── emit return value ─────────────────────────────────────────────

  describe("emit return value", () => {
    it("returns true when listeners exist, false when not", async () => {
      const o = await compileAndRun(`
        import { EventEmitter } from "events";
        const ee = new EventEmitter();
        ee.on("exists", () => {});
        console.log(ee.emit("exists"));
        console.log(ee.emit("missing"));
      `);
      expect(o.trim()).toBe("true\nfalse");
    });
  });

  // ─── Multiple listeners fire in order ──────────────────────────────

  describe("multiple listeners", () => {
    it("fire in registration order", async () => {
      const o = await compileAndRun(`
        import { EventEmitter } from "events";
        const ee = new EventEmitter();
        ee.on("seq", () => console.log("first"));
        ee.on("seq", () => console.log("second"));
        ee.on("seq", () => console.log("third"));
        ee.emit("seq");
      `);
      expect(o.trim()).toBe("first\nsecond\nthird");
    });
  });

  // ─── error event ───────────────────────────────────────────────────

  describe("error event", () => {
    it("handles error event with listener", async () => {
      const o = await compileAndRun(`
        import { EventEmitter } from "events";
        const ee = new EventEmitter();
        ee.on("error", (err: Error) => {
          console.log("caught: " + err.message);
        });
        ee.emit("error", new Error("boom"));
      `);
      expect(o.trim()).toBe("caught: boom");
    });
  });

  // ─── events.once static ────────────────────────────────────────────

  describe("events.once()", () => {
    it("returns a promise that resolves on event", async () => {
      const o = await compileAndRun(`
        import { EventEmitter, once } from "events";
        async function main() {
          const ee = new EventEmitter();
          setTimeout(() => ee.emit("ready", "go"), 10);
          const [val] = await once(ee, "ready");
          console.log(val);
        }
        main();
      `);
      expect(o.trim()).toBe("go");
    });
  });
});
