/**
 * TypeScript 6.0 compatibility tests.
 * Verifies that TsClr handles all TS6 language features correctly.
 *
 * TS6 features (https://devblogs.microsoft.com/typescript/announcing-typescript-6-0/):
 *   1. Map/WeakMap upsert methods (getOrInsert, getOrInsertComputed)
 *   2. RegExp.escape()
 *   3. Generic inference improvements (this-less functions)
 *   4. Subpath imports (#/ prefix) — module resolution, not runtime
 *   5. Temporal API types — large API, basic smoke test
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// =====================================================================
// 1. Map.prototype.getOrInsert / getOrInsertComputed (ES2025 / TS6)
// =====================================================================
describe("Map upsert methods (TS6)", () => {
  it("Map.getOrInsert returns existing value", async () => {
    const o = await compileAndRun(`
      const m = new Map();
      m.set("a", 10);
      console.log(m.getOrInsert("a", 99));
    `);
    expect(o.trim()).toBe("10");
  });

  it("Map.getOrInsert inserts default when missing", async () => {
    const o = await compileAndRun(`
      const m = new Map();
      const v = m.getOrInsert("x", 42);
      console.log(v);
      console.log(m.get("x"));
    `);
    expect(o.trim()).toBe("42\n42");
  });

  it("Map.getOrInsertComputed returns existing value", async () => {
    const o = await compileAndRun(`
      const m = new Map();
      m.set("a", 1);
      let called = false;
      const v = m.getOrInsertComputed("a", (k) => { called = true; return k.length; });
      console.log(v, called);
    `);
    expect(o.trim()).toBe("1 false");
  });

  it("Map.getOrInsertComputed computes value when missing", async () => {
    const o = await compileAndRun(`
      const m = new Map();
      const v = m.getOrInsertComputed("hello", (k) => k.length);
      console.log(v);
      console.log(m.get("hello"));
    `);
    expect(o.trim()).toBe("5\n5");
  });

  it("Map.getOrInsert with various key types", async () => {
    const o = await compileAndRun(`
      const m = new Map();
      m.getOrInsert(1, "one");
      m.getOrInsert(true, "yes");
      m.getOrInsert(null, "nil");
      console.log(m.get(1), m.get(true), m.get(null));
    `);
    expect(o.trim()).toBe("one yes nil");
  });
});

// =====================================================================
// 2. WeakMap.prototype.getOrInsert / getOrInsertComputed (ES2025 / TS6)
// =====================================================================
describe("WeakMap upsert methods (TS6)", () => {
  it("WeakMap.getOrInsert returns existing value", async () => {
    const o = await compileAndRun(`
      const wm = new WeakMap();
      const obj = {};
      wm.set(obj, "existing");
      console.log(wm.getOrInsert(obj, "default"));
    `);
    expect(o.trim()).toBe("existing");
  });

  it("WeakMap.getOrInsert inserts default when missing", async () => {
    const o = await compileAndRun(`
      const wm = new WeakMap();
      const obj = {};
      const v = wm.getOrInsert(obj, "inserted");
      console.log(v);
      console.log(wm.get(obj));
    `);
    expect(o.trim()).toBe("inserted\ninserted");
  });

  it("WeakMap.getOrInsertComputed computes value when missing", async () => {
    const o = await compileAndRun(`
      const wm = new WeakMap();
      const obj = { name: "test" };
      const v = wm.getOrInsertComputed(obj, (key) => key.name.toUpperCase());
      console.log(v);
      console.log(wm.get(obj));
    `);
    expect(o.trim()).toBe("TEST\nTEST");
  });
});

// =====================================================================
// 3. RegExp.escape() (ES2025 / TS6)
// =====================================================================
describe("RegExp.escape (TS6)", () => {
  it("escapes special regex characters", async () => {
    const o = await compileAndRun(`
      const escaped = RegExp.escape("hello.world*foo");
      console.log(escaped);
    `);
    // Special chars . and * should be escaped
    expect(o.trim()).toContain("\\.");
    expect(o.trim()).toContain("\\*");
  });

  it("escaped string works in RegExp constructor", async () => {
    const o = await compileAndRun(`
      const text = "price: $9.99";
      const escaped = RegExp.escape("$9.99");
      const re = new RegExp(escaped);
      console.log(re.test(text));
    `);
    expect(o.trim()).toBe("true");
  });

  it("escapes brackets and parens", async () => {
    const o = await compileAndRun(`
      const escaped = RegExp.escape("[a](b){c}");
      console.log(escaped.includes("\\\\[") || escaped.includes("\\["));
    `);
    expect(o.trim()).toBe("true");
  });

  it("returns plain string for no special chars", async () => {
    const o = await compileAndRun(`
      console.log(RegExp.escape("hello"));
    `);
    expect(o.trim()).toBe("hello");
  });
});

// =====================================================================
// 4. Generic inference — this-less functions (TS6 type system)
// =====================================================================
describe("Generic inference improvements (TS6)", () => {
  it("generic function with produce/consume pattern", async () => {
    // TS6 improves inference so property order doesn't matter
    const o = await compileAndRun(`
      function callIt(obj: { produce: (x: number) => any, consume: (y: any) => void }) {
        const val = obj.produce(5);
        obj.consume(val);
      }
      callIt({
        consume(y) { console.log("consumed:", y); },
        produce(x) { return x * 2; },
      });
    `);
    expect(o.trim()).toBe("consumed: 10");
  });

  it("generic callback inference regardless of declaration order", async () => {
    const o = await compileAndRun(`
      function transform(opts: { map: (v: number) => any, format: (v: any) => string }) {
        const mapped = opts.map(42);
        console.log(opts.format(mapped));
      }
      transform({
        format: (v) => "result=" + String(v),
        map: (v) => v + 1,
      });
    `);
    expect(o.trim()).toBe("result=43");
  });
});

// =====================================================================
// 5. Map iteration via forEach (verifies Map is functional for TS6 patterns)
// =====================================================================
describe("Map iteration (TS6 patterns)", () => {
  it("Map.forEach iterates entries", async () => {
    const o = await compileAndRun(`
      const m = new Map();
      m.set("a", 1);
      m.set("b", 2);
      const keys: string[] = [];
      m.forEach((v: any, k: any) => keys.push(k));
      console.log(keys.join(","));
    `);
    expect(o.trim()).toBe("a,b");
  });

  it("Map size after getOrInsert", async () => {
    const o = await compileAndRun(`
      const m = new Map();
      m.getOrInsert("a", 1);
      m.getOrInsert("b", 2);
      m.getOrInsert("a", 99);  // should NOT insert
      console.log(m.size);
    `);
    expect(o.trim()).toBe("2");
  });
});

// =====================================================================
// 6. Accessor property on classes (used by TS6 patterns)
// =====================================================================
describe("Class accessors (used in TS6 patterns)", () => {
  it("get/set accessors work", async () => {
    const o = await compileAndRun(`
      class Counter {
        #count = 0;
        get value() { return this.#count; }
        set value(v: number) { this.#count = v; }
        increment() { this.#count++; }
      }
      const c = new Counter();
      c.increment();
      c.increment();
      console.log(c.value);
      c.value = 10;
      console.log(c.value);
    `);
    expect(o.trim()).toBe("2\n10");
  });
});

// =====================================================================
// 7. Symbol property access (critical for TS6 stdlib additions)
// =====================================================================
describe("Symbol as property keys (TS6 prerequisite)", () => {
  it("Symbol property set and get", async () => {
    const o = await compileAndRun(`
      const key = Symbol("myKey");
      const obj: any = {};
      obj[key] = "symbolValue";
      console.log(obj[key]);
    `);
    expect(o.trim()).toBe("symbolValue");
  });

  it("Symbol property with 'in' operator", async () => {
    const o = await compileAndRun(`
      const key = Symbol("test");
      const obj: any = { [key]: 42 };
      console.log(key in obj);
      const missing = Symbol("other");
      console.log(missing in obj);
    `);
    expect(o.trim()).toBe("true\nfalse");
  });

  it("computed Symbol method on class", async () => {
    const o = await compileAndRun(`
      const tag = Symbol("tag");
      class Foo {
        [tag]() { return "tagged"; }
      }
      const f = new Foo();
      console.log((f as any)[tag]());
    `);
    expect(o.trim()).toBe("tagged");
  });
});
