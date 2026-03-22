/**
 * Node.js crypto module compatibility tests.
 * Reference: https://nodejs.org/api/crypto.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("crypto", () => {
  // ─── randomUUID ─────────────────────────────────────────────────────

  describe("randomUUID()", () => {
    it("returns a valid UUID v4 format", async () => {
      const o = await compileAndRun(`
        import * as crypto from "crypto";
        const uuid = crypto.randomUUID();
        const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
        console.log(pattern.test(uuid));
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── randomBytes ────────────────────────────────────────────────────

  describe("randomBytes()", () => {
    it("returns buffer of specified length", async () => {
      const o = await compileAndRun(`
        import * as crypto from "crypto";
        const buf = crypto.randomBytes(16);
        console.log(Buffer.isBuffer(buf));
        console.log(buf.length);
      `);
      expect(o.trim()).toBe("true\n16");
    });
  });

  // ─── randomInt ──────────────────────────────────────────────────────

  describe("randomInt()", () => {
    it("returns number in range", async () => {
      const o = await compileAndRun(`
        import * as crypto from "crypto";
        const val = crypto.randomInt(10, 20);
        console.log(val >= 10 && val < 20);
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── createHash ─────────────────────────────────────────────────────

  describe("createHash()", () => {
    it("computes sha256 hex digest", async () => {
      const o = await compileAndRun(`
        import * as crypto from "crypto";
        const hash = crypto.createHash("sha256").update("hello").digest("hex");
        console.log(hash);
      `);
      expect(o.trim()).toBe(
        "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
      );
    });

    it("computes md5 hex digest", async () => {
      const o = await compileAndRun(`
        import * as crypto from "crypto";
        const hash = crypto.createHash("md5").update("hello").digest("hex");
        console.log(hash);
      `);
      expect(o.trim()).toBe("5d41402abc4b2a76b9719d911017c592");
    });
  });

  // ─── createHmac ─────────────────────────────────────────────────────

  describe("createHmac()", () => {
    it("computes hmac sha256 hex digest", async () => {
      const o = await compileAndRun(`
        import * as crypto from "crypto";
        const hmac = crypto.createHmac("sha256", "secret").update("hello").digest("hex");
        console.log(hmac.length > 0);
        console.log(typeof hmac);
      `);
      expect(o.trim()).toBe("true\nstring");
    });
  });

  // ─── hash (one-shot) ───────────────────────────────────────────────

  describe("hash()", () => {
    it("computes one-shot sha256 hash", async () => {
      const o = await compileAndRun(`
        import * as crypto from "crypto";
        const h = crypto.hash("sha256", "hello");
        console.log(h);
      `);
      expect(o.trim()).toBe(
        "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
      );
    });
  });

  // ─── getHashes ──────────────────────────────────────────────────────

  describe("getHashes()", () => {
    it("returns array including sha256", async () => {
      const o = await compileAndRun(`
        import * as crypto from "crypto";
        const hashes = crypto.getHashes();
        console.log(Array.isArray(hashes));
        console.log(hashes.includes("sha256"));
      `);
      expect(o.trim()).toBe("true\ntrue");
    });
  });

  // ─── Cipher/Decipher ───────────────────────────────────────────────

  describe("createCipheriv / createDecipheriv", () => {
    it("encrypts and decrypts roundtrip", async () => {
      const o = await compileAndRun(`
        import * as crypto from "crypto";
        const algorithm = "aes-256-cbc";
        const key = crypto.randomBytes(32);
        const iv = crypto.randomBytes(16);
        const cipher = crypto.createCipheriv(algorithm, key, iv);
        let encrypted = cipher.update("hello world", "utf8", "hex");
        encrypted += cipher.final("hex");
        const decipher = crypto.createDecipheriv(algorithm, key, iv);
        let decrypted = decipher.update(encrypted, "hex", "utf8");
        decrypted += decipher.final("utf8");
        console.log(decrypted);
      `);
      expect(o.trim()).toBe("hello world");
    });
  });

  // ─── pbkdf2Sync ────────────────────────────────────────────────────

  describe("pbkdf2Sync()", () => {
    it("returns buffer of correct length", async () => {
      const o = await compileAndRun(`
        import * as crypto from "crypto";
        const result = crypto.pbkdf2Sync("password", "salt", 1000, 32, "sha256");
        console.log(Buffer.isBuffer(result));
        console.log(result.length);
      `);
      expect(o.trim()).toBe("true\n32");
    });
  });

  // ─── timingSafeEqual ───────────────────────────────────────────────

  describe("timingSafeEqual()", () => {
    it("returns true for equal buffers", async () => {
      const o = await compileAndRun(`
        import * as crypto from "crypto";
        const a = Buffer.from("hello");
        const b = Buffer.from("hello");
        console.log(crypto.timingSafeEqual(a, b));
      `);
      expect(o.trim()).toBe("true");
    });

    it("returns false for different buffers", async () => {
      const o = await compileAndRun(`
        import * as crypto from "crypto";
        const a = Buffer.from("hello");
        const b = Buffer.from("world");
        console.log(crypto.timingSafeEqual(a, b));
      `);
      expect(o.trim()).toBe("false");
    });
  });
});
