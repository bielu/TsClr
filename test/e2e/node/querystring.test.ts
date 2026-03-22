/**
 * Node.js querystring module compatibility tests.
 * Reference: https://nodejs.org/api/querystring.html
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../../helpers/compile-and-run";

describe("querystring", () => {
  // ─── parse ──────────────────────────────────────────────────────────

  describe("querystring.parse()", () => {
    it("converts query string to object", async () => {
      const o = await compileAndRun(`
        import * as qs from "querystring";
        const obj = qs.parse("foo=bar&baz=qux");
        console.log(obj.foo);
        console.log(obj.baz);
      `);
      expect(o.trim()).toBe("bar\nqux");
    });

    it("handles special characters", async () => {
      const o = await compileAndRun(`
        import * as qs from "querystring";
        const obj = qs.parse("name=hello%20world&key=a%26b");
        console.log(obj.name);
        console.log(obj.key);
      `);
      expect(o.trim()).toBe("hello world\na&b");
    });

    it("handles arrays (repeated keys)", async () => {
      const o = await compileAndRun(`
        import * as qs from "querystring";
        const obj = qs.parse("a=1&a=2&a=3");
        const val = obj.a;
        console.log(Array.isArray(val));
        console.log(JSON.stringify(val));
      `);
      expect(o.trim()).toBe("true\n[\"1\",\"2\",\"3\"]");
    });
  });

  // ─── stringify ──────────────────────────────────────────────────────

  describe("querystring.stringify()", () => {
    it("converts object to query string", async () => {
      const o = await compileAndRun(`
        import * as qs from "querystring";
        const str = qs.stringify({ foo: "bar", baz: "qux" });
        console.log(str);
      `);
      expect(o.trim()).toBe("foo=bar&baz=qux");
    });
  });

  // ─── roundtrip ─────────────────────────────────────────────────────

  describe("roundtrip", () => {
    it("parse(stringify(obj)) recovers original values", async () => {
      const o = await compileAndRun(`
        import * as qs from "querystring";
        const original = { x: "1", y: "2" };
        const result = qs.parse(qs.stringify(original));
        console.log(result.x);
        console.log(result.y);
      `);
      expect(o.trim()).toBe("1\n2");
    });
  });
});
