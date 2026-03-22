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
        const r = new Readable({ read() {} });
        console.log(typeof r);
        console.log(typeof r.on);
        console.log(typeof r.pipe);
      `);
      expect(o.trim()).toBe("object\nfunction\nfunction");
    });

    it("emits data and end events", async () => {
      const o = await compileAndRun(`
        import { Readable } from "stream";
        const r = new Readable({
          read() {
            this.push("hello");
            this.push(null);
          }
        });
        let data = "";
        r.on("data", (chunk: any) => { data += chunk.toString(); });
        r.on("end", () => { console.log(data); });
      `);
      expect(o.trim()).toBe("hello");
    });
  });

  // ─── Writable constructor ──────────────────────────────────────────

  describe("Writable", () => {
    it("can be constructed and written to", async () => {
      const o = await compileAndRun(`
        import { Writable } from "stream";
        let collected = "";
        const w = new Writable({
          write(chunk, encoding, callback) {
            collected += chunk.toString();
            callback();
          }
        });
        w.write("hello ");
        w.end("world");
        w.on("finish", () => { console.log(collected); });
      `);
      expect(o.trim()).toBe("hello world");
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
        pt.on("end", () => { console.log(data); });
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
    it("connects source to destination", async () => {
      const o = await compileAndRun(`
        import { Readable, Writable, pipeline } from "stream";
        const source = Readable.from(["hello", " ", "pipeline"]);
        let result = "";
        const sink = new Writable({
          write(chunk, enc, cb) {
            result += chunk.toString();
            cb();
          }
        });
        pipeline(source, sink, (err) => {
          if (err) console.log("error: " + err.message);
          else console.log(result);
        });
      `);
      expect(o.trim()).toBe("hello pipeline");
    });
  });
});
