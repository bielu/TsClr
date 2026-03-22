/**
 * Node.js http2 module compatibility tests.
 * Reference: https://nodejs.org/api/http2.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("http2", () => {
  // ─── MODULE IMPORT ──────────────────────────────────────────────────

  describe("module import", () => {
    it("can import the http2 module", async () => {
      const o = await compileAndRun(`
        import * as http2 from "http2";
        console.log(typeof http2);
      `);
      expect(o.trim()).toBe("object");
    });
  });

  // ─── CONSTANTS ──────────────────────────────────────────────────────

  describe("http2.constants", () => {
    it("has pseudo-header constants", async () => {
      const o = await compileAndRun(`
        import * as http2 from "http2";
        const c = http2.constants;
        console.log(c.HTTP2_HEADER_STATUS);
        console.log(c.HTTP2_HEADER_METHOD);
        console.log(c.HTTP2_HEADER_AUTHORITY);
        console.log(c.HTTP2_HEADER_SCHEME);
        console.log(c.HTTP2_HEADER_PATH);
      `);
      expect(o.trim()).toBe(":status\n:method\n:authority\n:scheme\n:path");
    });

    it("has standard header constants", async () => {
      const o = await compileAndRun(`
        import * as http2 from "http2";
        const c = http2.constants;
        console.log(c.HTTP2_HEADER_CONTENT_TYPE);
        console.log(c.HTTP2_HEADER_CONTENT_LENGTH);
        console.log(c.HTTP2_HEADER_ACCEPT_ENCODING);
      `);
      expect(o.trim()).toBe("content-type\ncontent-length\naccept-encoding");
    });

    it("has NGHTTP2_NO_ERROR constant", async () => {
      const o = await compileAndRun(`
        import * as http2 from "http2";
        console.log(http2.constants.NGHTTP2_NO_ERROR);
      `);
      expect(o.trim()).toBe("0");
    });

    it("constants is an object", async () => {
      const o = await compileAndRun(`
        import * as http2 from "http2";
        console.log(typeof http2.constants);
      `);
      expect(o.trim()).toBe("object");
    });
  });

  // ─── Http2ServerRequest ─────────────────────────────────────────────

  describe("Http2ServerRequest", () => {
    it("is exported as a constructor", async () => {
      const o = await compileAndRun(`
        import * as http2 from "http2";
        console.log(typeof http2.Http2ServerRequest);
      `);
      expect(o.trim()).toBe("function");
    });
  });

  // ─── Http2ServerResponse ────────────────────────────────────────────

  describe("Http2ServerResponse", () => {
    it("is exported as a constructor", async () => {
      const o = await compileAndRun(`
        import * as http2 from "http2";
        console.log(typeof http2.Http2ServerResponse);
      `);
      expect(o.trim()).toBe("function");
    });
  });
});
