/**
 * Node.js dns module compatibility tests.
 * Reference: https://nodejs.org/api/dns.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("dns", () => {
  // ─── dns.lookup ─────────────────────────────────────────────────────

  describe("dns.lookup()", () => {
    it("resolves localhost", async () => {
      const o = await compileAndRun(`
        import * as dns from "dns";
        dns.lookup("localhost", (err, address, family) => {
          console.log(err === null);
          console.log(typeof address);
          console.log(address === "127.0.0.1" || address === "::1");
        });
      `);
      const lines = o.trim().split("\n");
      expect(lines[0]).toBe("true");
      expect(lines[1]).toBe("string");
      expect(lines[2]).toBe("true");
    });
  });

  // ─── dns.resolve ────────────────────────────────────────────────────

  describe("dns.resolve()", () => {
    it("resolves a hostname", async () => {
      const o = await compileAndRun(`
        import * as dns from "dns";
        dns.resolve("localhost", (err, addresses) => {
          console.log(err === null);
          console.log(Array.isArray(addresses));
        });
      `);
      const lines = o.trim().split("\n");
      expect(lines[0]).toBe("true");
      expect(lines[1]).toBe("true");
    });
  });
});
