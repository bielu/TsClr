/**
 * Node.js URL module compatibility tests.
 * Reference: https://nodejs.org/api/url.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("url", () => {
  // ─── URL constructor ───────────────────────────────────────────────

  describe("new URL()", () => {
    it("parses a URL correctly", async () => {
      const o = await compileAndRun(`
        const u = new URL("https://example.com:8080/path?q=1#hash");
        console.log(typeof u);
      `);
      expect(o.trim()).toBe("object");
    });
  });

  // ─── URL properties ────────────────────────────────────────────────

  describe("URL properties", () => {
    it("exposes href, protocol, hostname, port, pathname, search, hash", async () => {
      const o = await compileAndRun(`
        const u = new URL("https://example.com:8080/path?q=1#hash");
        console.log(u.href);
        console.log(u.protocol);
        console.log(u.hostname);
        console.log(u.port);
        console.log(u.pathname);
        console.log(u.search);
        console.log(u.hash);
      `);
      const lines = o.trim().split("\n");
      expect(lines[0]).toBe("https://example.com:8080/path?q=1#hash");
      expect(lines[1]).toBe("https:");
      expect(lines[2]).toBe("example.com");
      expect(lines[3]).toBe("8080");
      expect(lines[4]).toBe("/path");
      expect(lines[5]).toBe("?q=1");
      expect(lines[6]).toBe("#hash");
    });
  });

  // ─── URLSearchParams ───────────────────────────────────────────────

  describe("URLSearchParams", () => {
    it("get() returns value for key", async () => {
      const o = await compileAndRun(`
        const params = new URLSearchParams("foo=bar&baz=qux");
        console.log(params.get("foo"));
        console.log(params.get("baz"));
        console.log(params.get("missing"));
      `);
      expect(o.trim()).toBe("bar\nqux\nnull");
    });

    it("set() adds or updates a key", async () => {
      const o = await compileAndRun(`
        const params = new URLSearchParams("a=1");
        params.set("a", "2");
        params.set("b", "3");
        console.log(params.get("a"));
        console.log(params.get("b"));
      `);
      expect(o.trim()).toBe("2\n3");
    });

    it("has() checks for key existence", async () => {
      const o = await compileAndRun(`
        const params = new URLSearchParams("x=1");
        console.log(params.has("x"));
        console.log(params.has("y"));
      `);
      expect(o.trim()).toBe("true\nfalse");
    });

    it("delete() removes a key", async () => {
      const o = await compileAndRun(`
        const params = new URLSearchParams("a=1&b=2");
        params.delete("a");
        console.log(params.has("a"));
        console.log(params.get("b"));
      `);
      expect(o.trim()).toBe("false\n2");
    });

    it("forEach iterates over entries", async () => {
      const o = await compileAndRun(`
        const params = new URLSearchParams("x=1&y=2");
        const pairs: string[] = [];
        params.forEach((value, key) => {
          pairs.push(key + "=" + value);
        });
        console.log(pairs.join(","));
      `);
      expect(o.trim()).toBe("x=1,y=2");
    });
  });

  // ─── URL.toString() ────────────────────────────────────────────────

  describe("URL.toString()", () => {
    it("returns full URL string", async () => {
      const o = await compileAndRun(`
        const u = new URL("https://example.com/path");
        console.log(u.toString());
      `);
      expect(o.trim()).toBe("https://example.com/path");
    });
  });
});
