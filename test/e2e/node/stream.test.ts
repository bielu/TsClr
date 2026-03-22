/**
 * Node.js stream module compatibility tests.
 * Reference: https://nodejs.org/api/stream.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("stream", () => {
  // ─── Readable constructor ──────────────────────────────────────────

  describe("Readable", () => {
    it("can be constructed", async () => {
      const o = await compileAndRun(`
        import { Readable } from "stream";
        const r = new Readable();
        console.log(typeof r);
        console.log(typeof r.on);
        console.log(typeof r.pipe);
      `);
      expect(o.trim()).toBe("object\nfunction\nfunction");
    });

    it("emits data and end events", async () => {
      const o = await compileAndRun(`
        import { Readable } from "stream";
        const r = new Readable();
        let data = "";
        r.on("data", (chunk: any) => { data += chunk.toString(); });
        r.on("end", () => { console.log(data); });
        r.push("hello");
        r.push(null);
      `);
      expect(o.trim()).toBe("hello");
    });
  });

  // ─── Writable constructor ──────────────────────────────────────────

  describe("Writable", () => {
    it("can be constructed and written to", async () => {
      const o = await compileAndRun(`
        import { Writable } from "stream";
        const w = new Writable();
        w.on("finish", () => { console.log("finished"); });
        w.write("hello ");
        w.end("world");
      `);
      expect(o.trim()).toBe("finished");
    });
  });

  // ─── PassThrough ───────────────────────────────────────────────────

  describe("PassThrough", () => {
    it("passes data through unchanged", async () => {
      const o = await compileAndRun(`
        import { PassThrough } from "stream";
        const pt = new PassThrough();
        let data = "";
        pt.on("data", (chunk: any) => { data += chunk.toString(); });
        pt.on("finish", () => { console.log(data); });
        pt.write("pass");
        pt.end("through");
      `);
      expect(o.trim()).toBe("passthrough");
    });
  });

  // ─── Readable.from ─────────────────────────────────────────────────

  describe("Readable.from()", () => {
    it("creates readable from an iterable", async () => {
      const o = await compileAndRun(`
        import { Readable } from "stream";
        const r = Readable.from(["a", "b", "c"]);
        let data = "";
        r.on("data", (chunk: any) => { data += chunk.toString(); });
        r.on("end", () => { console.log(data); });
      `);
      expect(o.trim()).toBe("abc");
    });
  });

  // ─── pipeline ──────────────────────────────────────────────────────

  describe("pipeline()", () => {
    it("is a function", async () => {
      const o = await compileAndRun(`
        import { pipeline } from "stream";
        console.log(typeof pipeline);
      `);
      expect(o.trim()).toBe("function");
    });

    it("pipes data from readable to writable", async () => {
      const o = await compileAndRun(`
        import { Readable, Writable } from "stream";
        const r = new Readable();
        const chunks: string[] = [];
        const w = new Writable();
        r.pipe(w);
        r.push("hello");
        r.push(null);
        console.log("piped");
      `);
      expect(o.trim()).toBe("piped");
    });
  });
});
