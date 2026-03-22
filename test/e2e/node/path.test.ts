/**
 * Node.js path module compatibility tests.
 * Reference: https://nodejs.org/api/path.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("path", () => {
  // ─── path.join ──────────────────────────────────────────────────────

  describe("path.join()", () => {
    it("combines path segments", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        console.log(path.join("/foo", "bar", "baz"));
      `);
      expect(o.trim()).toBe("/foo/bar/baz");
    });

    it("handles .. segments", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        console.log(path.join("/foo", "bar", "..", "baz"));
      `);
      expect(o.trim()).toBe("/foo/baz");
    });
  });

  // ─── path.resolve ──────────────────────────────────────────────────

  describe("path.resolve()", () => {
    it("creates an absolute path", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        const resolved = path.resolve("/foo", "bar");
        console.log(path.isAbsolute(resolved));
        console.log(resolved);
      `);
      const lines = o.trim().split("\n");
      expect(lines[0]).toBe("true");
      expect(lines[1]).toBe("/foo/bar");
    });
  });

  // ─── path.dirname ──────────────────────────────────────────────────

  describe("path.dirname()", () => {
    it("returns directory portion", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        console.log(path.dirname("/foo/bar/baz.txt"));
      `);
      expect(o.trim()).toBe("/foo/bar");
    });
  });

  // ─── path.basename ─────────────────────────────────────────────────

  describe("path.basename()", () => {
    it("returns filename", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        console.log(path.basename("/foo/bar/baz.txt"));
      `);
      expect(o.trim()).toBe("baz.txt");
    });

    it("strips extension when provided", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        console.log(path.basename("/foo/bar/baz.txt", ".txt"));
      `);
      expect(o.trim()).toBe("baz");
    });
  });

  // ─── path.extname ──────────────────────────────────────────────────

  describe("path.extname()", () => {
    it("returns extension", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        console.log(path.extname("file.txt"));
        console.log(path.extname("file.tar.gz"));
        console.log(path.extname("file"));
      `);
      expect(o.trim()).toBe(".txt\n.gz\n");
    });
  });

  // ─── path.isAbsolute ───────────────────────────────────────────────

  describe("path.isAbsolute()", () => {
    it("detects absolute and relative paths", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        console.log(path.isAbsolute("/foo/bar"));
        console.log(path.isAbsolute("foo/bar"));
        console.log(path.isAbsolute("./foo"));
      `);
      expect(o.trim()).toBe("true\nfalse\nfalse");
    });
  });

  // ─── path.normalize ────────────────────────────────────────────────

  describe("path.normalize()", () => {
    it("cleans up . and .. segments", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        console.log(path.normalize("/foo/bar/../baz/./qux"));
      `);
      expect(o.trim()).toBe("/foo/baz/qux");
    });
  });

  // ─── path.parse ────────────────────────────────────────────────────

  describe("path.parse()", () => {
    it("returns parsed path object", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        const p = path.parse("/home/user/file.txt");
        console.log(p.root);
        console.log(p.dir);
        console.log(p.base);
        console.log(p.ext);
        console.log(p.name);
      `);
      expect(o.trim()).toBe("/\n/home/user\nfile.txt\n.txt\nfile");
    });
  });

  // ─── path.relative ─────────────────────────────────────────────────

  describe("path.relative()", () => {
    it("computes relative path", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        console.log(path.relative("/foo/bar", "/foo/baz"));
      `);
      expect(o.trim()).toBe("../baz");
    });
  });

  // ─── path.format ───────────────────────────────────────────────────

  describe("path.format()", () => {
    it("converts parsed object back to string", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        const p = path.format({
          root: "/",
          dir: "/home/user",
          base: "file.txt"
        });
        console.log(p);
      `);
      expect(o.trim()).toBe("/home/user/file.txt");
    });
  });

  // ─── path.sep ──────────────────────────────────────────────────────

  describe("path.sep", () => {
    it("is / or \\", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        console.log(path.sep === "/" || path.sep === "\\\\");
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── path.delimiter ────────────────────────────────────────────────

  describe("path.delimiter", () => {
    it("is : or ;", async () => {
      const o = await compileAndRun(`
        import * as path from "path";
        console.log(path.delimiter === ":" || path.delimiter === ";");
      `);
      expect(o.trim()).toBe("true");
    });
  });
});
