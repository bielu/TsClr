/**
 * Node.js child_process module compatibility tests.
 * Reference: https://nodejs.org/api/child_process.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("child_process", () => {
  // ─── execSync ───────────────────────────────────────────────────────

  describe("execSync()", () => {
    it("returns stdout as buffer by default", async () => {
      const o = await compileAndRun(`
        import { execSync } from "child_process";
        const result = execSync("echo hello");
        console.log(Buffer.isBuffer(result));
      `);
      expect(o.trim()).toBe("true");
    });

    it("returns string with encoding option", async () => {
      const o = await compileAndRun(`
        import { execSync } from "child_process";
        const result = execSync("echo hello", { encoding: "utf8" });
        console.log(typeof result);
        console.log(result.trim());
      `);
      expect(o.trim()).toBe("string\nhello");
    });

    it("throws on non-zero exit code", async () => {
      const o = await compileAndRun(`
        import { execSync } from "child_process";
        try {
          execSync("exit 1");
        } catch (e) {
          console.log("caught");
        }
      `);
      expect(o.trim()).toBe("caught");
    });
  });

  // ─── spawnSync ──────────────────────────────────────────────────────

  describe("spawnSync()", () => {
    it("returns object with status code", async () => {
      const o = await compileAndRun(`
        import { spawnSync } from "child_process";
        const result = spawnSync("echo", ["hello"]);
        console.log(result.status);
      `);
      expect(o.trim()).toBe("0");
    });

    it("captures stdout", async () => {
      const o = await compileAndRun(`
        import { spawnSync } from "child_process";
        const result = spawnSync("echo", ["hello"], { encoding: "utf8" });
        console.log(result.stdout.trim());
      `);
      expect(o.trim()).toBe("hello");
    });
  });

  // ─── exec ───────────────────────────────────────────────────────────

  describe("exec()", () => {
    it("calls callback with stdout", async () => {
      const o = await compileAndRun(`
        import { exec } from "child_process";
        exec("echo hello", (error, stdout, stderr) => {
          console.log(error === null);
          console.log(stdout.trim());
          console.log(typeof stderr);
        });
      `);
      const lines = o.trim().split("\n");
      expect(lines[0]).toBe("true");
      expect(lines[1]).toBe("hello");
      expect(lines[2]).toBe("string");
    });
  });
});
