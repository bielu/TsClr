/**
 * Node.js process global compatibility tests.
 * Reference: https://nodejs.org/api/process.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("process", () => {
  // ─── process.platform ──────────────────────────────────────────────

  describe("process.platform", () => {
    it("is a string", async () => {
      const o = await compileAndRun(`
        console.log(typeof process.platform);
        console.log(process.platform.length > 0);
      `);
      expect(o.trim()).toBe("string\ntrue");
    });
  });

  // ─── process.arch ──────────────────────────────────────────────────

  describe("process.arch", () => {
    it("is a string", async () => {
      const o = await compileAndRun(`
        console.log(typeof process.arch);
        console.log(process.arch.length > 0);
      `);
      expect(o.trim()).toBe("string\ntrue");
    });
  });

  // ─── process.version ───────────────────────────────────────────────

  describe("process.version", () => {
    it("starts with v", async () => {
      const o = await compileAndRun(`
        console.log(process.version.startsWith("v"));
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── process.pid ───────────────────────────────────────────────────

  describe("process.pid", () => {
    it("is a positive number", async () => {
      const o = await compileAndRun(`
        console.log(typeof process.pid);
        console.log(process.pid > 0);
      `);
      expect(o.trim()).toBe("number\ntrue");
    });
  });

  // ─── process.cwd() ─────────────────────────────────────────────────

  describe("process.cwd()", () => {
    it("returns a string", async () => {
      const o = await compileAndRun(`
        console.log(typeof process.cwd());
        console.log(process.cwd().length > 0);
      `);
      expect(o.trim()).toBe("string\ntrue");
    });
  });

  // ─── process.env ───────────────────────────────────────────────────

  describe("process.env", () => {
    it("is an object", async () => {
      const o = await compileAndRun(`
        console.log(typeof process.env);
      `);
      expect(o.trim()).toBe("object");
    });
  });

  // ─── process.argv ──────────────────────────────────────────────────

  describe("process.argv", () => {
    it("is an array", async () => {
      const o = await compileAndRun(`
        console.log(Array.isArray(process.argv));
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── process.stdout ────────────────────────────────────────────────

  describe("process.stdout", () => {
    it("is an object with write method", async () => {
      const o = await compileAndRun(`
        console.log(typeof process.stdout);
        console.log(typeof process.stdout.write);
      `);
      expect(o.trim()).toBe("object\nfunction");
    });
  });

  // ─── process.stderr ────────────────────────────────────────────────

  describe("process.stderr", () => {
    it("is an object with write method", async () => {
      const o = await compileAndRun(`
        console.log(typeof process.stderr);
        console.log(typeof process.stderr.write);
      `);
      expect(o.trim()).toBe("object\nfunction");
    });
  });

  // ─── process.hrtime() ──────────────────────────────────────────────

  describe("process.hrtime()", () => {
    it("returns array with [seconds, nanoseconds]", async () => {
      const o = await compileAndRun(`
        const hr = process.hrtime();
        console.log(Array.isArray(hr));
        console.log(hr.length);
        console.log(typeof hr[0]);
        console.log(hr[0] >= 0);
      `);
      expect(o.trim()).toBe("true\n2\nnumber\ntrue");
    });
  });

  // ─── process.memoryUsage() ─────────────────────────────────────────

  describe("process.memoryUsage()", () => {
    it("returns object with memory fields", async () => {
      const o = await compileAndRun(`
        const mem = process.memoryUsage();
        console.log(typeof mem);
        console.log(typeof mem.heapTotal);
        console.log(typeof mem.heapUsed);
        console.log(mem.heapTotal > 0);
      `);
      expect(o.trim()).toBe("object\nnumber\nnumber\ntrue");
    });
  });

  // ─── process.uptime() ──────────────────────────────────────────────

  describe("process.uptime()", () => {
    it("returns a positive number", async () => {
      const o = await compileAndRun(`
        console.log(typeof process.uptime());
        console.log(process.uptime() >= 0);
      `);
      expect(o.trim()).toBe("number\ntrue");
    });
  });

  // ─── process.nextTick ──────────────────────────────────────────────

  describe("process.nextTick()", () => {
    it("fires callback", async () => {
      const o = await compileAndRun(`
        process.nextTick(() => {
          console.log("next tick fired");
        });
      `);
      expect(o.trim()).toBe("next tick fired");
    });
  });
});
