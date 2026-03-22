/**
 * Node.js string_decoder module compatibility tests.
 * Reference: https://nodejs.org/api/string_decoder.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("string_decoder", () => {
  // ─── StringDecoder write ───────────────────────────────────────────

  describe("StringDecoder.write()", () => {
    it("decodes a utf-8 buffer", async () => {
      const o = await compileAndRun(`
        import { StringDecoder } from "string_decoder";
        const decoder = new StringDecoder("utf8");
        const buf = Buffer.from("hello");
        console.log(decoder.write(buf));
      `);
      expect(o.trim()).toBe("hello");
    });

    it("handles multi-byte characters split across chunks", async () => {
      const o = await compileAndRun(`
        import { StringDecoder } from "string_decoder";
        const decoder = new StringDecoder("utf8");
        const euroSign = Buffer.from([0xE2, 0x82, 0xAC]);
        const part1 = euroSign.slice(0, 2);
        const part2 = euroSign.slice(2);
        let result = decoder.write(part1);
        result += decoder.write(part2);
        console.log(result.length > 0);
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── StringDecoder end ─────────────────────────────────────────────

  describe("StringDecoder.end()", () => {
    it("flushes remaining bytes", async () => {
      const o = await compileAndRun(`
        import { StringDecoder } from "string_decoder";
        const decoder = new StringDecoder("utf8");
        const buf = Buffer.from("world");
        decoder.write(buf);
        const flushed = decoder.end();
        console.log(typeof flushed);
      `);
      expect(o.trim()).toBe("string");
    });

    it("end with buffer decodes and flushes", async () => {
      const o = await compileAndRun(`
        import { StringDecoder } from "string_decoder";
        const decoder = new StringDecoder("utf8");
        const result = decoder.end(Buffer.from("final"));
        console.log(result);
      `);
      expect(o.trim()).toBe("final");
    });
  });
});
