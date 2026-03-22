/**
 * Node.js http module compatibility tests.
 * Reference: https://nodejs.org/api/http.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("http", () => {
  // ─── METHODS ────────────────────────────────────────────────────────

  describe("http.METHODS", () => {
    it("is an array containing standard HTTP methods", async () => {
      const o = await compileAndRun(`
        import * as http from "http";
        console.log(Array.isArray(http.METHODS));
        console.log(http.METHODS.includes("GET"));
        console.log(http.METHODS.includes("POST"));
        console.log(http.METHODS.includes("PUT"));
        console.log(http.METHODS.includes("DELETE"));
      `);
      expect(o.trim()).toBe("true\ntrue\ntrue\ntrue\ntrue");
    });
  });

  // ─── STATUS_CODES ──────────────────────────────────────────────────

  describe("http.STATUS_CODES", () => {
    it("maps status codes to messages", async () => {
      const o = await compileAndRun(`
        import * as http from "http";
        console.log(typeof http.STATUS_CODES);
        console.log(http.STATUS_CODES[200]);
        console.log(http.STATUS_CODES[404]);
        console.log(http.STATUS_CODES[500]);
      `);
      expect(o.trim()).toBe("object\nOK\nNot Found\nInternal Server Error");
    });
  });

  // ─── createServer ──────────────────────────────────────────────────

  describe("http.createServer()", () => {
    it("returns object with listen method", async () => {
      const o = await compileAndRun(`
        import * as http from "http";
        const server = http.createServer((req, res) => {
          res.end("ok");
        });
        console.log(typeof server);
        console.log(typeof server.listen);
      `);
      expect(o.trim()).toBe("object\nfunction");
    });
  });

  // ─── ServerResponse / IncomingMessage ──────────────────────────────

  describe("ServerResponse and IncomingMessage", () => {
    it("classes exist on http module", async () => {
      const o = await compileAndRun(`
        import * as http from "http";
        console.log(typeof http.ServerResponse);
        console.log(typeof http.IncomingMessage);
      `);
      expect(o.trim()).toBe("function\nfunction");
    });
  });
});
