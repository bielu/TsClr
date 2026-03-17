import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("Closures", () => {
  it("basic closure captures outer variable", async () => {
    const output = await compileAndRun(`
      function makeGreeter(greeting) {
        return (name) => greeting + ", " + name + "!";
      }
      const hi = makeGreeter("Hi");
      console.log(hi("Alice"));
      console.log(hi("Bob"));
    `);
    expect(output.trim()).toBe("Hi, Alice!\nHi, Bob!");
  });

  it("closure mutation (counter)", async () => {
    const output = await compileAndRun(`
      function makeCounter() {
        let count = 0;
        return {
          increment: () => { count = count + 1; return count; },
          get: () => count
        };
      }
      const c = makeCounter();
      console.log(c.get());
      c.increment();
      c.increment();
      console.log(c.get());
    `);
    expect(output.trim()).toBe("0\n2");
  });

  it("closure over loop variable with let", async () => {
    const output = await compileAndRun(`
      const fns = [];
      for (let i = 0; i < 3; i++) {
        fns.push(() => i);
      }
      console.log(fns[0]());
      console.log(fns[1]());
      console.log(fns[2]());
    `);
    expect(output.trim()).toBe("0\n1\n2");
  });

  it("closure captures different values via function calls", async () => {
    const output = await compileAndRun(`
      function makeValueFn(val) {
        return () => val;
      }
      const fn0 = makeValueFn(0);
      const fn1 = makeValueFn(1);
      const fn2 = makeValueFn(2);
      console.log(fn0());
      console.log(fn1());
      console.log(fn2());
    `);
    expect(output.trim()).toBe("0\n1\n2");
  });

  it("nested closures", async () => {
    const output = await compileAndRun(`
      function outer(x) {
        return function middle(y) {
          return function inner(z) {
            return x + y + z;
          };
        };
      }
      console.log(outer(1)(2)(3));
    `);
    expect(output.trim()).toBe("6");
  });

  it("IIFE (immediately invoked function expression)", async () => {
    const output = await compileAndRun(`
      const result = ((x) => x * x)(7);
      console.log(result);
    `);
    expect(output.trim()).toBe("49");
  });
});
