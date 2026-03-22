/**
 * Node.js Buffer compatibility tests.
 * Reference: https://nodejs.org/api/buffer.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("Buffer", () => {
  // ─── Buffer.from ────────────────────────────────────────────────────

  describe("Buffer.from()", () => {
    it("creates buffer from string", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.from("hello");
        console.log(buf.toString());
      `);
      expect(o.trim()).toBe("hello");
    });

    it("creates buffer from array", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.from([72, 101, 108, 108, 111]);
        console.log(buf.toString());
      `);
      expect(o.trim()).toBe("Hello");
    });

    it("creates buffer from another buffer", async () => {
      const o = await compileAndRun(`
        const buf1 = Buffer.from("copy me");
        const buf2 = Buffer.from(buf1);
        console.log(buf2.toString());
      `);
      expect(o.trim()).toBe("copy me");
    });
  });

  // ─── Buffer.alloc / allocUnsafe ─────────────────────────────────────

  describe("Buffer.alloc()", () => {
    it("allocates zero-filled buffer of given size", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.alloc(5);
        console.log(buf.length);
        console.log(buf[0]);
      `);
      expect(o.trim()).toBe("5\n0");
    });

    it("allocUnsafe creates buffer of given size", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.allocUnsafe(10);
        console.log(buf.length);
      `);
      expect(o.trim()).toBe("10");
    });
  });

  // ─── Static methods ─────────────────────────────────────────────────

  describe("Buffer.isBuffer()", () => {
    it("returns true for buffers", async () => {
      const o = await compileAndRun(`
        console.log(Buffer.isBuffer(Buffer.from("x")));
        console.log(Buffer.isBuffer("not a buffer"));
      `);
      expect(o.trim()).toBe("true\nfalse");
    });
  });

  describe("Buffer.isEncoding()", () => {
    it("returns true for valid encodings", async () => {
      const o = await compileAndRun(`
        console.log(Buffer.isEncoding("utf8"));
        console.log(Buffer.isEncoding("hex"));
        console.log(Buffer.isEncoding("invalid"));
      `);
      expect(o.trim()).toBe("true\ntrue\nfalse");
    });
  });

  describe("Buffer.byteLength()", () => {
    it("returns byte length of string", async () => {
      const o = await compileAndRun(`
        console.log(Buffer.byteLength("hello"));
      `);
      expect(o.trim()).toBe("5");
    });
  });

  describe("Buffer.concat()", () => {
    it("concatenates multiple buffers", async () => {
      const o = await compileAndRun(`
        const a = Buffer.from("hel");
        const b = Buffer.from("lo");
        const c = Buffer.concat([a, b]);
        console.log(c.toString());
      `);
      expect(o.trim()).toBe("hello");
    });
  });

  describe("Buffer.compare()", () => {
    it("compares two buffers", async () => {
      const o = await compileAndRun(`
        const a = Buffer.from("abc");
        const b = Buffer.from("abc");
        const c = Buffer.from("abd");
        console.log(Buffer.compare(a, b));
        console.log(Buffer.compare(a, c) < 0);
      `);
      expect(o.trim()).toBe("0\ntrue");
    });
  });

  // ─── toString encodings ─────────────────────────────────────────────

  describe("buf.toString()", () => {
    it("converts to hex", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.from("AB");
        console.log(buf.toString("hex"));
      `);
      expect(o.trim()).toBe("4142");
    });

    it("converts to base64", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.from("Hello");
        console.log(buf.toString("base64"));
      `);
      expect(o.trim()).toBe("SGVsbG8=");
    });
  });

  // ─── Slice / subarray / copy ────────────────────────────────────────

  describe("buf.slice() and buf.subarray()", () => {
    it("slices buffer", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.from("hello world");
        console.log(buf.slice(0, 5).toString());
      `);
      expect(o.trim()).toBe("hello");
    });

    it("subarray works like slice", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.from("hello world");
        console.log(buf.subarray(6).toString());
      `);
      expect(o.trim()).toBe("world");
    });
  });

  describe("buf.copy()", () => {
    it("copies bytes between buffers", async () => {
      const o = await compileAndRun(`
        const src = Buffer.from("hello");
        const dst = Buffer.alloc(5);
        src.copy(dst);
        console.log(dst.toString());
      `);
      expect(o.trim()).toBe("hello");
    });
  });

  // ─── Search methods ─────────────────────────────────────────────────

  describe("buf.indexOf() / lastIndexOf() / includes()", () => {
    it("finds byte in buffer", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.from("hello world hello");
        console.log(buf.indexOf("world"));
        console.log(buf.lastIndexOf("hello"));
        console.log(buf.includes("world"));
        console.log(buf.includes("xyz"));
      `);
      expect(o.trim()).toBe("6\n12\ntrue\nfalse");
    });
  });

  // ─── fill / equals ──────────────────────────────────────────────────

  describe("buf.fill()", () => {
    it("fills buffer with value", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.alloc(3);
        buf.fill(65);
        console.log(buf.toString());
      `);
      expect(o.trim()).toBe("AAA");
    });
  });

  describe("buf.equals()", () => {
    it("compares buffers for equality", async () => {
      const o = await compileAndRun(`
        const a = Buffer.from("abc");
        const b = Buffer.from("abc");
        const c = Buffer.from("xyz");
        console.log(a.equals(b));
        console.log(a.equals(c));
      `);
      expect(o.trim()).toBe("true\nfalse");
    });
  });

  // ─── toJSON ─────────────────────────────────────────────────────────

  describe("buf.toJSON()", () => {
    it("returns object with type and data", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.from([1, 2, 3]);
        const json = buf.toJSON();
        console.log(json.type);
        console.log(JSON.stringify(json.data));
      `);
      expect(o.trim()).toBe("Buffer\n[1,2,3]");
    });
  });

  // ─── length ─────────────────────────────────────────────────────────

  describe("buf.length", () => {
    it("returns byte length", async () => {
      const o = await compileAndRun(`
        console.log(Buffer.from("hello").length);
      `);
      expect(o.trim()).toBe("5");
    });
  });

  // ─── Read/Write integers ────────────────────────────────────────────

  describe("integer read/write", () => {
    it("readUInt8 / writeUInt8", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.alloc(1);
        buf.writeUInt8(255, 0);
        console.log(buf.readUInt8(0));
      `);
      expect(o.trim()).toBe("255");
    });

    it("readUInt16BE / writeUInt16BE", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.alloc(2);
        buf.writeUInt16BE(0x0102, 0);
        console.log(buf.readUInt16BE(0));
      `);
      expect(o.trim()).toBe("258");
    });

    it("readUInt16LE / writeUInt16LE", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.alloc(2);
        buf.writeUInt16LE(0x0102, 0);
        console.log(buf.readUInt16LE(0));
      `);
      expect(o.trim()).toBe("258");
    });

    it("readUInt32BE / writeUInt32BE", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.alloc(4);
        buf.writeUInt32BE(305419896, 0);
        console.log(buf.readUInt32BE(0));
      `);
      expect(o.trim()).toBe("305419896");
    });

    it("readUInt32LE / writeUInt32LE", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.alloc(4);
        buf.writeUInt32LE(305419896, 0);
        console.log(buf.readUInt32LE(0));
      `);
      expect(o.trim()).toBe("305419896");
    });

    it("readInt8 / writeInt8", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.alloc(1);
        buf.writeInt8(-128, 0);
        console.log(buf.readInt8(0));
      `);
      expect(o.trim()).toBe("-128");
    });
  });

  // ─── Read/Write floats and doubles ──────────────────────────────────

  describe("float/double read/write", () => {
    it("readFloatBE / writeFloatBE roundtrip", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.alloc(4);
        buf.writeFloatBE(3.14, 0);
        const val = buf.readFloatBE(0);
        console.log(Math.abs(val - 3.14) < 0.001);
      `);
      expect(o.trim()).toBe("true");
    });

    it("readFloatLE / writeFloatLE roundtrip", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.alloc(4);
        buf.writeFloatLE(2.5, 0);
        console.log(buf.readFloatLE(0));
      `);
      expect(o.trim()).toBe("2.5");
    });

    it("readDoubleBE / writeDoubleBE roundtrip", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.alloc(8);
        buf.writeDoubleBE(3.141592653589793, 0);
        console.log(buf.readDoubleBE(0));
      `);
      expect(o.trim()).toBe("3.141592653589793");
    });

    it("readDoubleLE / writeDoubleLE roundtrip", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.alloc(8);
        buf.writeDoubleLE(2.718281828459045, 0);
        console.log(buf.readDoubleLE(0));
      `);
      expect(o.trim()).toBe("2.718281828459045");
    });
  });

  // ─── Swap methods ──────────────────────────────────────────────────

  describe("swap methods", () => {
    it("swap16 swaps byte pairs", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.from([0x01, 0x02, 0x03, 0x04]);
        buf.swap16();
        console.log(buf[0] + "," + buf[1] + "," + buf[2] + "," + buf[3]);
      `);
      expect(o.trim()).toBe("2,1,4,3");
    });

    it("swap32 swaps 4-byte groups", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.from([0x01, 0x02, 0x03, 0x04]);
        buf.swap32();
        console.log(buf[0] + "," + buf[1] + "," + buf[2] + "," + buf[3]);
      `);
      expect(o.trim()).toBe("4,3,2,1");
    });

    it("swap64 swaps 8-byte groups", async () => {
      const o = await compileAndRun(`
        const buf = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
        buf.swap64();
        console.log(buf[0] + "," + buf[7]);
      `);
      expect(o.trim()).toBe("8,1");
    });
  });
});
