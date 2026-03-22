/**
 * Node.js zlib module compatibility tests.
 * Reference: https://nodejs.org/api/zlib.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("zlib", () => {
  // ─── gzip / gunzip ─────────────────────────────────────────────────

  describe("gzipSync / gunzipSync", () => {
    it("roundtrips data through gzip compression", async () => {
      const o = await compileAndRun(`
        import * as zlib from "zlib";
        const input = Buffer.from("hello zlib gzip");
        const compressed = zlib.gzipSync(input);
        console.log(compressed.length > 0);
        console.log(compressed.length !== input.length);
        const decompressed = zlib.gunzipSync(compressed);
        console.log(decompressed.toString());
      `);
      expect(o.trim()).toBe("true\ntrue\nhello zlib gzip");
    });
  });

  // ─── deflate / inflate ─────────────────────────────────────────────

  describe("deflateSync / inflateSync", () => {
    it("roundtrips data through deflate compression", async () => {
      const o = await compileAndRun(`
        import * as zlib from "zlib";
        const input = Buffer.from("hello zlib deflate");
        const compressed = zlib.deflateSync(input);
        console.log(compressed.length > 0);
        const decompressed = zlib.inflateSync(compressed);
        console.log(decompressed.toString());
      `);
      expect(o.trim()).toBe("true\nhello zlib deflate");
    });
  });

  // ─── brotli ────────────────────────────────────────────────────────

  describe("brotliCompressSync / brotliDecompressSync", () => {
    it("roundtrips data through brotli compression", async () => {
      const o = await compileAndRun(`
        import * as zlib from "zlib";
        const input = Buffer.from("hello zlib brotli");
        const compressed = zlib.brotliCompressSync(input);
        console.log(compressed.length > 0);
        const decompressed = zlib.brotliDecompressSync(compressed);
        console.log(decompressed.toString());
      `);
      expect(o.trim()).toBe("true\nhello zlib brotli");
    });
  });
});
