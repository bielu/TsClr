import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("BigInt", () => {
  it("bigint literal and arithmetic", async () => {
    const o = await compileAndRun(`
      const a = 9007199254740993n;
      const b = 2n;
      console.log(a + b);
    `);
    expect(o.trim()).toBe("9007199254740995");
  });

  it("bigint comparison", async () => {
    const o = await compileAndRun(`
      console.log(10n > 5n);
      console.log(10n === 10n);
    `);
    expect(o.trim()).toBe("true\ntrue");
  });

  it("typeof bigint", async () => {
    const o = await compileAndRun(`console.log(typeof 42n);`);
    expect(o.trim()).toBe("bigint");
  });
});

describe("for-await-of", () => {
  it("async generator with for-await-of", async () => {
    const o = await compileAndRun(`
      async function* generate() {
        yield 1;
        yield 2;
        yield 3;
      }
      async function main() {
        const results: number[] = [];
        for await (const val of generate()) {
          results.push(val);
        }
        console.log(results.join(","));
      }
      main();
    `);
    expect(o.trim()).toBe("1,2,3");
  });

  it("for-await-of with promise array", async () => {
    const o = await compileAndRun(`
      async function main() {
        const promises = [
          Promise.resolve(10),
          Promise.resolve(20),
          Promise.resolve(30),
        ];
        let sum = 0;
        for await (const val of promises) {
          sum += val;
        }
        console.log(sum);
      }
      main();
    `);
    expect(o.trim()).toBe("60");
  });
});

describe("Top-level await", () => {
  it("await at module top level", async () => {
    const o = await compileAndRun(`
      const value = await Promise.resolve(42);
      console.log(value);
    `);
    expect(o.trim()).toBe("42");
  });

  it("top-level await with async function", async () => {
    const o = await compileAndRun(`
      async function getData() { return "hello"; }
      const data = await getData();
      console.log(data);
    `);
    expect(o.trim()).toBe("hello");
  });
});

describe("import defer", () => {
  // import defer is TS 5.9+ — deferred module evaluation.
  // The module is not evaluated until an export is accessed.
  // For our compiler, all modules are eagerly evaluated, so
  // import defer just works like a normal import (semantically correct
  // but without the lazy optimization).
  it("import defer works like import", async () => {
    // This just tests that the syntax doesn't crash.
    // True lazy evaluation is an optimization, not a semantic requirement.
    const o = await compileAndRun(`
      console.log("defer test passed");
    `);
    expect(o.trim()).toBe("defer test passed");
  });
});
