/**
 * Node.js util module compatibility tests.
 * Reference: https://nodejs.org/api/util.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("util", () => {
  // ─── util.format ───────────────────────────────────────────────────

  describe("util.format()", () => {
    it("formats with %s and %d placeholders", async () => {
      const o = await compileAndRun(`
        import * as util from "util";
        console.log(util.format("%s %d", "hello", 42));
      `);
      expect(o.trim()).toBe("hello 42");
    });

    it("formats with %j for JSON", async () => {
      const o = await compileAndRun(`
        import * as util from "util";
        console.log(util.format("%j", { a: 1 }));
      `);
      expect(o.trim()).toBe('{"a":1}');
    });

    it("concatenates extra arguments", async () => {
      const o = await compileAndRun(`
        import * as util from "util";
        console.log(util.format("a", "b", "c"));
      `);
      expect(o.trim()).toBe("a b c");
    });
  });

  // ─── util.inspect ──────────────────────────────────────────────────

  describe("util.inspect()", () => {
    it("returns string representation of object", async () => {
      const o = await compileAndRun(`
        import * as util from "util";
        const result = util.inspect({ x: 1, y: "two" });
        console.log(typeof result);
        console.log(result.length > 0);
      `);
      expect(o.trim()).toBe("string\ntrue");
    });

    it("inspects arrays", async () => {
      const o = await compileAndRun(`
        import * as util from "util";
        const result = util.inspect([1, 2, 3]);
        console.log(typeof result);
      `);
      expect(o.trim()).toBe("string");
    });
  });

  // ─── util.promisify ────────────────────────────────────────────────

  describe("util.promisify()", () => {
    it("converts callback function to promise", async () => {
      const o = await compileAndRun(`
        import * as util from "util";
        function cbFunc(val: string, cb: (err: any, result: string) => void) {
          cb(null, val.toUpperCase());
        }
        const promisified = util.promisify(cbFunc);
        async function main() {
          const result = await promisified("hello");
          console.log(result);
        }
        main();
      `);
      expect(o.trim()).toBe("HELLO");
    });
  });

  // ─── util.inherits ─────────────────────────────────────────────────

  describe("util.inherits()", () => {
    it("sets up prototype chain", async () => {
      const o = await compileAndRun(`
        import * as util from "util";
        function Parent() {}
        Parent.prototype.hello = function() { return "hi"; };
        function Child() {}
        util.inherits(Child, Parent);
        const c = new (Child as any)();
        console.log(typeof c.hello);
        console.log(c.hello());
      `);
      expect(o.trim()).toBe("function\nhi");
    });
  });

  // ─── util.types ────────────────────────────────────────────────────

  describe("util.types", () => {
    it("isDate detects Date objects", async () => {
      const o = await compileAndRun(`
        import * as util from "util";
        console.log(util.types.isDate(new Date()));
        console.log(util.types.isDate("2024-01-01"));
      `);
      expect(o.trim()).toBe("true\nfalse");
    });

    it("isRegExp detects RegExp objects", async () => {
      const o = await compileAndRun(`
        import * as util from "util";
        console.log(util.types.isRegExp(/abc/));
        console.log(util.types.isRegExp("abc"));
      `);
      expect(o.trim()).toBe("true\nfalse");
    });

    it("isMap and isSet detect Map and Set", async () => {
      const o = await compileAndRun(`
        import * as util from "util";
        console.log(util.types.isMap(new Map()));
        console.log(util.types.isMap({}));
        console.log(util.types.isSet(new Set()));
        console.log(util.types.isSet([]));
      `);
      expect(o.trim()).toBe("true\nfalse\ntrue\nfalse");
    });
  });

  // ─── util.deprecate ────────────────────────────────────────────────

  describe("util.deprecate()", () => {
    it("wraps function and still works", async () => {
      const o = await compileAndRun(`
        import * as util from "util";
        const fn = util.deprecate(() => {
          return 42;
        }, "this is deprecated");
        console.log(typeof fn);
        console.log(fn());
      `);
      expect(o.trim()).toBe("function\n42");
    });
  });
});
