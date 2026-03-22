/**
 * Node.js os module compatibility tests.
 * Reference: https://nodejs.org/api/os.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("os", () => {
  // ─── os.platform() ─────────────────────────────────────────────────

  describe("os.platform()", () => {
    it("returns a string", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        const p = os.platform();
        console.log(typeof p);
        console.log(p.length > 0);
      `);
      expect(o.trim()).toBe("string\ntrue");
    });
  });

  // ─── os.arch() ──────────────────────────────────────────────────────

  describe("os.arch()", () => {
    it("returns a string", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        console.log(typeof os.arch());
        console.log(os.arch().length > 0);
      `);
      expect(o.trim()).toBe("string\ntrue");
    });
  });

  // ─── os.homedir() ──────────────────────────────────────────────────

  describe("os.homedir()", () => {
    it("returns a path string", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        const h = os.homedir();
        console.log(typeof h);
        console.log(h.length > 0);
      `);
      expect(o.trim()).toBe("string\ntrue");
    });
  });

  // ─── os.tmpdir() ───────────────────────────────────────────────────

  describe("os.tmpdir()", () => {
    it("returns a string", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        console.log(typeof os.tmpdir());
        console.log(os.tmpdir().length > 0);
      `);
      expect(o.trim()).toBe("string\ntrue");
    });
  });

  // ─── os.hostname() ─────────────────────────────────────────────────

  describe("os.hostname()", () => {
    it("returns non-empty string", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        console.log(typeof os.hostname());
        console.log(os.hostname().length > 0);
      `);
      expect(o.trim()).toBe("string\ntrue");
    });
  });

  // ─── os.type() ──────────────────────────────────────────────────────

  describe("os.type()", () => {
    it("returns a known OS type string", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        const t = os.type();
        console.log(typeof t);
        console.log(["Darwin", "Linux", "Windows_NT"].includes(t));
      `);
      expect(o.trim()).toBe("string\ntrue");
    });
  });

  // ─── os.release() ──────────────────────────────────────────────────

  describe("os.release()", () => {
    it("returns a string", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        console.log(typeof os.release());
        console.log(os.release().length > 0);
      `);
      expect(o.trim()).toBe("string\ntrue");
    });
  });

  // ─── os.cpus() ──────────────────────────────────────────────────────

  describe("os.cpus()", () => {
    it("returns an array", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        const cpus = os.cpus();
        console.log(Array.isArray(cpus));
        console.log(cpus.length > 0);
      `);
      expect(o.trim()).toBe("true\ntrue");
    });
  });

  // ─── os.freemem() ──────────────────────────────────────────────────

  describe("os.freemem()", () => {
    it("returns positive number", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        console.log(typeof os.freemem());
        console.log(os.freemem() > 0);
      `);
      expect(o.trim()).toBe("number\ntrue");
    });
  });

  // ─── os.totalmem() ─────────────────────────────────────────────────

  describe("os.totalmem()", () => {
    it("returns positive number", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        console.log(typeof os.totalmem());
        console.log(os.totalmem() > 0);
      `);
      expect(o.trim()).toBe("number\ntrue");
    });
  });

  // ─── os.uptime() ───────────────────────────────────────────────────

  describe("os.uptime()", () => {
    it("returns positive number", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        console.log(typeof os.uptime());
        console.log(os.uptime() > 0);
      `);
      expect(o.trim()).toBe("number\ntrue");
    });
  });

  // ─── os.EOL ─────────────────────────────────────────────────────────

  describe("os.EOL", () => {
    it("is a string", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        console.log(typeof os.EOL);
        console.log(os.EOL.length > 0);
      `);
      expect(o.trim()).toBe("string\ntrue");
    });
  });

  // ─── os.endianness() ───────────────────────────────────────────────

  describe("os.endianness()", () => {
    it("returns BE or LE", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        const e = os.endianness();
        console.log(e === "BE" || e === "LE");
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── os.networkInterfaces() ────────────────────────────────────────

  describe("os.networkInterfaces()", () => {
    it("returns an object", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        const ifaces = os.networkInterfaces();
        console.log(typeof ifaces);
        console.log(ifaces !== null);
      `);
      expect(o.trim()).toBe("object\ntrue");
    });
  });

  // ─── os.userInfo() ─────────────────────────────────────────────────

  describe("os.userInfo()", () => {
    it("returns object with username", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        const info = os.userInfo();
        console.log(typeof info);
        console.log(typeof info.username);
        console.log(info.username.length > 0);
      `);
      expect(o.trim()).toBe("object\nstring\ntrue");
    });
  });

  // ─── os.constants ──────────────────────────────────────────────────

  describe("os.constants", () => {
    it("has signals and errno properties", async () => {
      const o = await compileAndRun(`
        import * as os from "os";
        console.log(typeof os.constants);
        console.log(typeof os.constants.signals);
        console.log(typeof os.constants.errno);
      `);
      expect(o.trim()).toBe("object\nobject\nobject");
    });
  });
});
