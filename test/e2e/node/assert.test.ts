/**
 * Node.js assert module compatibility tests.
 * Reference: https://nodejs.org/api/assert.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("assert", () => {
  // ─── assert.ok / assert() ──────────────────────────────────────────

  describe("assert.ok(value)", () => {
    it("does not throw for truthy values", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        assert.ok(true);
        assert.ok(1);
        assert.ok("hello");
        assert.ok({});
        assert.ok([]);
        console.log("pass");
      `);
      expect(o.trim()).toBe("pass");
    });

    it("throws for falsy values", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        try { assert.ok(false); } catch { console.log("caught false"); }
        try { assert.ok(0); } catch { console.log("caught 0"); }
        try { assert.ok(""); } catch { console.log("caught empty"); }
        try { assert.ok(null); } catch { console.log("caught null"); }
        try { assert.ok(undefined); } catch { console.log("caught undef"); }
      `);
      expect(o.trim()).toBe(
        "caught false\ncaught 0\ncaught empty\ncaught null\ncaught undef"
      );
    });
  });

  // ─── assert.strictEqual ────────────────────────────────────────────

  describe("assert.strictEqual(actual, expected)", () => {
    it("does not throw when values are strictly equal", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        assert.strictEqual(1, 1);
        assert.strictEqual("abc", "abc");
        assert.strictEqual(true, true);
        assert.strictEqual(null, null);
        assert.strictEqual(undefined, undefined);
        console.log("pass");
      `);
      expect(o.trim()).toBe("pass");
    });

    it("throws when values are not strictly equal", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        let threw = false;
        try { assert.strictEqual(1, 2); } catch { threw = true; }
        console.log(threw);
      `);
      expect(o.trim()).toBe("true");
    });

    it("distinguishes types (no coercion)", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        let threw = false;
        try { assert.strictEqual(1, "1"); } catch { threw = true; }
        console.log(threw);
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── assert.notStrictEqual ─────────────────────────────────────────

  describe("assert.notStrictEqual(actual, expected)", () => {
    it("does not throw when values differ", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        assert.notStrictEqual(1, 2);
        assert.notStrictEqual("a", "b");
        console.log("pass");
      `);
      expect(o.trim()).toBe("pass");
    });

    it("throws when values are strictly equal", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        let threw = false;
        try { assert.notStrictEqual(1, 1); } catch { threw = true; }
        console.log(threw);
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── assert.deepStrictEqual ────────────────────────────────────────

  describe("assert.deepStrictEqual(actual, expected)", () => {
    it("does not throw for deeply equal objects", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        assert.deepStrictEqual({ a: 1, b: 2 }, { a: 1, b: 2 });
        assert.deepStrictEqual([1, 2, 3], [1, 2, 3]);
        console.log("pass");
      `);
      expect(o.trim()).toBe("pass");
    });

    it("throws for structurally different objects", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        let threw = false;
        try { assert.deepStrictEqual({ a: 1 }, { a: 2 }); } catch { threw = true; }
        console.log(threw);
      `);
      expect(o.trim()).toBe("true");
    });

    it("handles nested objects", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        assert.deepStrictEqual(
          { a: { b: { c: 1 } } },
          { a: { b: { c: 1 } } }
        );
        console.log("pass");
      `);
      expect(o.trim()).toBe("pass");
    });

    it("handles arrays with objects", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        assert.deepStrictEqual(
          [{ x: 1 }, { y: 2 }],
          [{ x: 1 }, { y: 2 }]
        );
        console.log("pass");
      `);
      expect(o.trim()).toBe("pass");
    });
  });

  // ─── assert.notDeepStrictEqual ─────────────────────────────────────

  describe("assert.notDeepStrictEqual(actual, expected)", () => {
    it("does not throw for structurally different objects", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        assert.notDeepStrictEqual({ a: 1 }, { a: 2 });
        console.log("pass");
      `);
      expect(o.trim()).toBe("pass");
    });

    it("throws for deeply equal objects", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        let threw = false;
        try { assert.notDeepStrictEqual({ a: 1 }, { a: 1 }); } catch { threw = true; }
        console.log(threw);
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── assert.throws ─────────────────────────────────────────────────

  describe("assert.throws(fn[, error])", () => {
    it("does not throw when function throws", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        assert.throws(() => { throw new Error("boom"); });
        console.log("pass");
      `);
      expect(o.trim()).toBe("pass");
    });

    it("throws when function does not throw", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        let threw = false;
        try { assert.throws(() => {}); } catch { threw = true; }
        console.log(threw);
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── assert.doesNotThrow ───────────────────────────────────────────

  describe("assert.doesNotThrow(fn)", () => {
    it("does not throw when function succeeds", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        assert.doesNotThrow(() => { return 42; });
        console.log("pass");
      `);
      expect(o.trim()).toBe("pass");
    });

    it("throws when function throws", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        let threw = false;
        try { assert.doesNotThrow(() => { throw new Error("boom"); }); } catch { threw = true; }
        console.log(threw);
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── assert.fail ───────────────────────────────────────────────────

  describe("assert.fail([message])", () => {
    it("always throws", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        let threw = false;
        try { assert.fail(); } catch { threw = true; }
        console.log(threw);
      `);
      expect(o.trim()).toBe("true");
    });

    it("throws with custom message", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        try { assert.fail("custom message"); } catch (e: any) { console.log(e.message); }
      `);
      expect(o.trim()).toBe("custom message");
    });
  });

  // ─── assert.match ──────────────────────────────────────────────────

  describe("assert.match(string, regexp)", () => {
    it("does not throw when string matches", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        assert.match("hello world", /hello/);
        console.log("pass");
      `);
      expect(o.trim()).toBe("pass");
    });

    it("throws when string does not match", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        let threw = false;
        try { assert.match("hello", /xyz/); } catch { threw = true; }
        console.log(threw);
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── assert.ifError ────────────────────────────────────────────────

  describe("assert.ifError(value)", () => {
    it("does not throw for null or undefined", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        assert.ifError(null);
        assert.ifError(undefined);
        console.log("pass");
      `);
      expect(o.trim()).toBe("pass");
    });

    it("throws for truthy error values", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        let threw = false;
        try { assert.ifError(new Error("err")); } catch { threw = true; }
        console.log(threw);
      `);
      expect(o.trim()).toBe("true");
    });
  });

  // ─── assert.rejects ────────────────────────────────────────────────

  describe("assert.rejects(asyncFn)", () => {
    it("resolves when async function rejects", async () => {
      const o = await compileAndRun(`
        import * as assert from "assert";
        async function main() {
          await assert.rejects(async () => { throw new Error("boom"); });
          console.log("pass");
        }
        main();
      `);
      expect(o.trim()).toBe("pass");
    });
  });
});
