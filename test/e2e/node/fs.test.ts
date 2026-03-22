/**
 * Node.js fs module compatibility tests.
 * Reference: https://nodejs.org/api/fs.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("fs", () => {
  // ─── readFileSync / writeFileSync roundtrip ─────────────────────────

  describe("readFileSync / writeFileSync", () => {
    it("writes and reads a file", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const file = path.join(os.tmpdir(), "tsclr-test-rw-" + Date.now() + ".txt");
        fs.writeFileSync(file, "hello world");
        const data = fs.readFileSync(file, "utf8");
        console.log(data);
        fs.unlinkSync(file);
      `);
      expect(o.trim()).toBe("hello world");
    });

    it("reads file with encoding option", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const file = path.join(os.tmpdir(), "tsclr-test-enc-" + Date.now() + ".txt");
        fs.writeFileSync(file, "encoded");
        const data = fs.readFileSync(file, { encoding: "utf8" });
        console.log(typeof data);
        console.log(data);
        fs.unlinkSync(file);
      `);
      expect(o.trim()).toBe("string\nencoded");
    });
  });

  // ─── existsSync ────────────────────────────────────────────────────

  describe("existsSync()", () => {
    it("returns true for existing and false for non-existing", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const file = path.join(os.tmpdir(), "tsclr-test-exists-" + Date.now() + ".txt");
        fs.writeFileSync(file, "x");
        console.log(fs.existsSync(file));
        fs.unlinkSync(file);
        console.log(fs.existsSync(file));
        console.log(fs.existsSync("/no/such/file/ever"));
      `);
      expect(o.trim()).toBe("true\nfalse\nfalse");
    });
  });

  // ─── mkdirSync / rmdirSync ─────────────────────────────────────────

  describe("mkdirSync / rmdirSync", () => {
    it("creates and removes a directory", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const dir = path.join(os.tmpdir(), "tsclr-test-dir-" + Date.now());
        fs.mkdirSync(dir);
        console.log(fs.existsSync(dir));
        fs.rmdirSync(dir);
        console.log(fs.existsSync(dir));
      `);
      expect(o.trim()).toBe("true\nfalse");
    });
  });

  // ─── readdirSync ───────────────────────────────────────────────────

  describe("readdirSync()", () => {
    it("lists directory contents", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const dir = path.join(os.tmpdir(), "tsclr-test-readdir-" + Date.now());
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir, "a.txt"), "a");
        fs.writeFileSync(path.join(dir, "b.txt"), "b");
        const files = fs.readdirSync(dir);
        console.log(files.length);
        console.log(files.includes("a.txt"));
        console.log(files.includes("b.txt"));
        fs.unlinkSync(path.join(dir, "a.txt"));
        fs.unlinkSync(path.join(dir, "b.txt"));
        fs.rmdirSync(dir);
      `);
      expect(o.trim()).toBe("2\ntrue\ntrue");
    });
  });

  // ─── statSync ──────────────────────────────────────────────────────

  describe("statSync()", () => {
    it("returns stat object with methods", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const file = path.join(os.tmpdir(), "tsclr-test-stat-" + Date.now() + ".txt");
        fs.writeFileSync(file, "hello");
        const stat = fs.statSync(file);
        console.log(stat.isFile());
        console.log(stat.isDirectory());
        console.log(stat.size);
        fs.unlinkSync(file);
      `);
      expect(o.trim()).toBe("true\nfalse\n5");
    });
  });

  // ─── unlinkSync ────────────────────────────────────────────────────

  describe("unlinkSync()", () => {
    it("deletes a file", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const file = path.join(os.tmpdir(), "tsclr-test-unlink-" + Date.now() + ".txt");
        fs.writeFileSync(file, "delete me");
        fs.unlinkSync(file);
        console.log(fs.existsSync(file));
      `);
      expect(o.trim()).toBe("false");
    });
  });

  // ─── renameSync ────────────────────────────────────────────────────

  describe("renameSync()", () => {
    it("renames a file", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const src = path.join(os.tmpdir(), "tsclr-test-rename-src-" + Date.now() + ".txt");
        const dst = path.join(os.tmpdir(), "tsclr-test-rename-dst-" + Date.now() + ".txt");
        fs.writeFileSync(src, "moved");
        fs.renameSync(src, dst);
        console.log(fs.existsSync(src));
        console.log(fs.readFileSync(dst, "utf8"));
        fs.unlinkSync(dst);
      `);
      expect(o.trim()).toBe("false\nmoved");
    });
  });

  // ─── appendFileSync ────────────────────────────────────────────────

  describe("appendFileSync()", () => {
    it("appends to a file", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const file = path.join(os.tmpdir(), "tsclr-test-append-" + Date.now() + ".txt");
        fs.writeFileSync(file, "hello");
        fs.appendFileSync(file, " world");
        console.log(fs.readFileSync(file, "utf8"));
        fs.unlinkSync(file);
      `);
      expect(o.trim()).toBe("hello world");
    });
  });

  // ─── copyFileSync ──────────────────────────────────────────────────

  describe("copyFileSync()", () => {
    it("copies a file", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const src = path.join(os.tmpdir(), "tsclr-test-copy-src-" + Date.now() + ".txt");
        const dst = path.join(os.tmpdir(), "tsclr-test-copy-dst-" + Date.now() + ".txt");
        fs.writeFileSync(src, "copied");
        fs.copyFileSync(src, dst);
        console.log(fs.readFileSync(dst, "utf8"));
        fs.unlinkSync(src);
        fs.unlinkSync(dst);
      `);
      expect(o.trim()).toBe("copied");
    });
  });

  // ─── accessSync ────────────────────────────────────────────────────

  describe("accessSync()", () => {
    it("does not throw for existing file", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const file = path.join(os.tmpdir(), "tsclr-test-access-" + Date.now() + ".txt");
        fs.writeFileSync(file, "x");
        try {
          fs.accessSync(file, fs.constants.F_OK);
          console.log("accessible");
        } catch {
          console.log("not accessible");
        }
        fs.unlinkSync(file);
      `);
      expect(o.trim()).toBe("accessible");
    });

    it("throws for non-existing file", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        try {
          fs.accessSync("/no/such/file", fs.constants.F_OK);
          console.log("accessible");
        } catch {
          console.log("not accessible");
        }
      `);
      expect(o.trim()).toBe("not accessible");
    });
  });

  // ─── mkdtempSync ──────────────────────────────────────────────────

  describe("mkdtempSync()", () => {
    it("creates a temp directory with prefix", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const prefix = path.join(os.tmpdir(), "tsclr-mkdtemp-");
        const dir = fs.mkdtempSync(prefix);
        console.log(dir.startsWith(prefix));
        console.log(fs.existsSync(dir));
        fs.rmdirSync(dir);
      `);
      expect(o.trim()).toBe("true\ntrue");
    });
  });

  // ─── realpathSync ──────────────────────────────────────────────────

  describe("realpathSync()", () => {
    it("resolves path", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as os from "os";
        const resolved = fs.realpathSync(os.tmpdir());
        console.log(typeof resolved);
        console.log(resolved.length > 0);
      `);
      expect(o.trim()).toBe("string\ntrue");
    });
  });

  // ─── lstatSync ─────────────────────────────────────────────────────

  describe("lstatSync()", () => {
    it("returns stat for file", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const file = path.join(os.tmpdir(), "tsclr-test-lstat-" + Date.now() + ".txt");
        fs.writeFileSync(file, "x");
        const stat = fs.lstatSync(file);
        console.log(stat.isFile());
        console.log(stat.isSymbolicLink());
        fs.unlinkSync(file);
      `);
      expect(o.trim()).toBe("true\nfalse");
    });
  });

  // ─── truncateSync ──────────────────────────────────────────────────

  describe("truncateSync()", () => {
    it("truncates file to specified length", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const file = path.join(os.tmpdir(), "tsclr-test-trunc-" + Date.now() + ".txt");
        fs.writeFileSync(file, "hello world");
        fs.truncateSync(file, 5);
        console.log(fs.readFileSync(file, "utf8"));
        fs.unlinkSync(file);
      `);
      expect(o.trim()).toBe("hello");
    });
  });

  // ─── fs.promises ───────────────────────────────────────────────────

  describe("fs.promises", () => {
    it("readFile and writeFile work with promises", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        async function main() {
          const file = path.join(os.tmpdir(), "tsclr-test-promises-" + Date.now() + ".txt");
          await fs.promises.writeFile(file, "async hello");
          const data = await fs.promises.readFile(file, "utf8");
          console.log(data);
          fs.unlinkSync(file);
        }
        main();
      `);
      expect(o.trim()).toBe("async hello");
    });
  });

  // ─── createReadStream ──────────────────────────────────────────────

  describe("createReadStream()", () => {
    it("reads file via stream", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const file = path.join(os.tmpdir(), "tsclr-test-rs-" + Date.now() + ".txt");
        fs.writeFileSync(file, "stream data");
        const stream = fs.createReadStream(file, { encoding: "utf8" });
        let content = "";
        stream.on("data", (chunk: string) => { content += chunk; });
        stream.on("end", () => {
          console.log(content);
          fs.unlinkSync(file);
        });
      `);
      expect(o.trim()).toBe("stream data");
    });
  });

  // ─── createWriteStream ─────────────────────────────────────────────

  describe("createWriteStream()", () => {
    it("writes file via stream", async () => {
      const o = await compileAndRun(`
        import * as fs from "fs";
        import * as path from "path";
        import * as os from "os";
        const file = path.join(os.tmpdir(), "tsclr-test-ws-" + Date.now() + ".txt");
        const stream = fs.createWriteStream(file);
        stream.write("written ");
        stream.on("finish", () => {
          console.log(fs.readFileSync(file, "utf8"));
          fs.unlinkSync(file);
        });
        stream.end("via stream");
      `);
      expect(o.trim()).toBe("written via stream");
    });
  });
});
