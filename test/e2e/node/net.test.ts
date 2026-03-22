/**
 * Node.js net module compatibility tests.
 * Reference: https://nodejs.org/api/net.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("net", () => {
  // ─── net.isIP ───────────────────────────────────────────────────────

  describe("net.isIP()", () => {
    it("returns 4 for IPv4 addresses", async () => {
      const o = await compileAndRun(`
        import * as net from "net";
        console.log(net.isIP("127.0.0.1"));
        console.log(net.isIP("192.168.1.1"));
      `);
      expect(o.trim()).toBe("4\n4");
    });

    it("returns 6 for IPv6 addresses", async () => {
      const o = await compileAndRun(`
        import * as net from "net";
        console.log(net.isIP("::1"));
        console.log(net.isIP("fe80::1"));
      `);
      expect(o.trim()).toBe("6\n6");
    });

    it("returns 0 for invalid addresses", async () => {
      const o = await compileAndRun(`
        import * as net from "net";
        console.log(net.isIP("not-an-ip"));
        console.log(net.isIP(""));
      `);
      expect(o.trim()).toBe("0\n0");
    });
  });

  // ─── net.isIPv4 ────────────────────────────────────────────────────

  describe("net.isIPv4()", () => {
    it("returns true for IPv4, false otherwise", async () => {
      const o = await compileAndRun(`
        import * as net from "net";
        console.log(net.isIPv4("10.0.0.1"));
        console.log(net.isIPv4("::1"));
        console.log(net.isIPv4("abc"));
      `);
      expect(o.trim()).toBe("true\nfalse\nfalse");
    });
  });

  // ─── net.isIPv6 ────────────────────────────────────────────────────

  describe("net.isIPv6()", () => {
    it("returns true for IPv6, false otherwise", async () => {
      const o = await compileAndRun(`
        import * as net from "net";
        console.log(net.isIPv6("::1"));
        console.log(net.isIPv6("192.168.0.1"));
        console.log(net.isIPv6("xyz"));
      `);
      expect(o.trim()).toBe("true\nfalse\nfalse");
    });
  });
});
