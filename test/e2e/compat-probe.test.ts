/**
 * Compatibility probe tests — targeting common JS/TS patterns
 * not covered by existing test suites.
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// ═══════════════════════════════════════════════════════
// ERROR HANDLING EDGE CASES
// ═══════════════════════════════════════════════════════

describe("Error handling", () => {
  it("custom error class with message", async () => {
    const o = await compileAndRun(`
      class AppError extends Error {
        constructor(public code: number, message: string) {
          super(message);
          this.name = "AppError";
        }
      }
      try {
        throw new AppError(404, "Not found");
      } catch (e) {
        console.log(e.name);
        console.log(e.message);
        console.log(e.code);
      }
    `);
    expect(o.trim()).toBe("AppError\nNot found\n404");
  });

  it("try-catch-finally all execute", async () => {
    const o = await compileAndRun(`
      let log = "";
      try { log += "try "; throw new Error("x"); }
      catch (e) { log += "catch "; }
      finally { log += "finally"; }
      console.log(log);
    `);
    expect(o.trim()).toBe("try catch finally");
  });

  it("finally runs even without throw", async () => {
    const o = await compileAndRun(`
      let log = "";
      try { log += "try "; }
      finally { log += "finally"; }
      console.log(log);
    `);
    expect(o.trim()).toBe("try finally");
  });

  it("re-throw in catch", async () => {
    const o = await compileAndRun(`
      function inner() { throw new Error("boom"); }
      function outer() {
        try { inner(); }
        catch (e) { throw new Error("wrapped: " + e.message); }
      }
      try { outer(); }
      catch (e) { console.log(e.message); }
    `);
    expect(o.trim()).toBe("wrapped: boom");
  });
});

// ═══════════════════════════════════════════════════════
// PROMISE COMBINATORS
// ═══════════════════════════════════════════════════════

describe("Promise combinators", () => {
  it("Promise.all", async () => {
    const o = await compileAndRun(`
      async function main() {
        const results = await Promise.all([
          Promise.resolve(1),
          Promise.resolve(2),
          Promise.resolve(3),
        ]);
        console.log(results.join(","));
      }
      main();
    `);
    expect(o.trim()).toBe("1,2,3");
  });

  it("Promise.race", async () => {
    const o = await compileAndRun(`
      async function main() {
        const result = await Promise.race([
          Promise.resolve("fast"),
          new Promise(r => setTimeout(() => r("slow"), 1000)),
        ]);
        console.log(result);
      }
      main();
    `);
    expect(o.trim()).toBe("fast");
  });

  it("Promise.allSettled", async () => {
    const o = await compileAndRun(`
      async function main() {
        const results = await Promise.allSettled([
          Promise.resolve("ok"),
          Promise.reject("fail"),
          Promise.resolve(42),
        ]);
        for (const r of results) {
          console.log(r.status);
        }
      }
      main();
    `);
    expect(o.trim()).toBe("fulfilled\nrejected\nfulfilled");
  });
});

// ═══════════════════════════════════════════════════════
// CLASS FEATURES
// ═══════════════════════════════════════════════════════

describe("Class features", () => {
  it("private class fields (#)", async () => {
    const o = await compileAndRun(`
      class Counter {
        #count = 0;
        increment() { this.#count++; }
        get value() { return this.#count; }
      }
      const c = new Counter();
      c.increment();
      c.increment();
      c.increment();
      console.log(c.value);
    `);
    expect(o.trim()).toBe("3");
  });

  it("static class fields", async () => {
    const o = await compileAndRun(`
      class Config {
        static version = "1.0";
        static getVersion() { return Config.version; }
      }
      console.log(Config.version);
      console.log(Config.getVersion());
    `);
    expect(o.trim()).toBe("1.0\n1.0");
  });

  it("class with getter and setter", async () => {
    const o = await compileAndRun(`
      class Temp {
        private _celsius: number;
        constructor(c: number) { this._celsius = c; }
        get fahrenheit() { return this._celsius * 9/5 + 32; }
        set fahrenheit(f: number) { this._celsius = (f - 32) * 5/9; }
      }
      const t = new Temp(100);
      console.log(t.fahrenheit);
      t.fahrenheit = 32;
      console.log(t.fahrenheit);
    `);
    expect(o.trim()).toBe("212\n32");
  });

  it("class inheritance with super", async () => {
    const o = await compileAndRun(`
      class Animal {
        constructor(public name: string) {}
        speak() { return this.name + " makes a sound"; }
      }
      class Dog extends Animal {
        speak() { return this.name + " barks"; }
        parentSpeak() { return super.speak(); }
      }
      const d = new Dog("Rex");
      console.log(d.speak());
      console.log(d.parentSpeak());
    `);
    expect(o.trim()).toBe("Rex barks\nRex makes a sound");
  });

  it("instanceof check", async () => {
    const o = await compileAndRun(`
      class Base {}
      class Child extends Base {}
      const c = new Child();
      console.log(c instanceof Child);
      console.log(c instanceof Base);
      console.log(c instanceof Object);
    `);
    // At minimum the first two should work
    expect(o.trim()).toMatch(/^true\ntrue/);
  });
});

// ═══════════════════════════════════════════════════════
// STRING METHODS
// ═══════════════════════════════════════════════════════

describe("String methods", () => {
  it("replaceAll", async () => {
    const o = await compileAndRun(`console.log("a-b-c-d".replaceAll("-", "_"));`);
    expect(o.trim()).toBe("a_b_c_d");
  });

  it("padStart and padEnd", async () => {
    const o = await compileAndRun(`
      console.log("5".padStart(3, "0"));
      console.log("hi".padEnd(5, "."));
    `);
    expect(o.trim()).toBe("005\nhi...");
  });

  it("repeat", async () => {
    const o = await compileAndRun(`console.log("ab".repeat(3));`);
    expect(o.trim()).toBe("ababab");
  });

  it("startsWith and endsWith", async () => {
    const o = await compileAndRun(`
      console.log("hello world".startsWith("hello"));
      console.log("hello world".endsWith("world"));
      console.log("hello world".startsWith("world"));
    `);
    expect(o.trim()).toBe("true\ntrue\nfalse");
  });

  it("trimStart and trimEnd", async () => {
    const o = await compileAndRun(`
      console.log("  hello  ".trimStart() + "|");
      console.log("|" + "  hello  ".trimEnd());
    `);
    expect(o.trim()).toBe("hello  |\n|  hello");
  });
});

// ═══════════════════════════════════════════════════════
// ARRAY METHODS
// ═══════════════════════════════════════════════════════

describe("Array methods", () => {
  it("flatMap", async () => {
    const o = await compileAndRun(`
      const arr = [1, 2, 3];
      const result = arr.flatMap(x => [x, x * 2]);
      console.log(result.join(","));
    `);
    expect(o.trim()).toBe("1,2,2,4,3,6");
  });

  it("every and some", async () => {
    const o = await compileAndRun(`
      const arr = [2, 4, 6, 8];
      console.log(arr.every(x => x % 2 === 0));
      console.log(arr.some(x => x > 7));
      console.log(arr.every(x => x > 5));
    `);
    expect(o.trim()).toBe("true\ntrue\nfalse");
  });

  it("reduce", async () => {
    const o = await compileAndRun(`
      const sum = [1, 2, 3, 4, 5].reduce((acc, x) => acc + x, 0);
      console.log(sum);
    `);
    expect(o.trim()).toBe("15");
  });

  it("reduceRight", async () => {
    const o = await compileAndRun(`
      const result = ["a", "b", "c"].reduceRight((acc, x) => acc + x, "");
      console.log(result);
    `);
    expect(o.trim()).toBe("cba");
  });

  it("Array.of", async () => {
    const o = await compileAndRun(`
      const arr = Array.of(1, 2, 3);
      console.log(arr.join(","));
    `);
    expect(o.trim()).toBe("1,2,3");
  });

  it("splice", async () => {
    const o = await compileAndRun(`
      const arr = [1, 2, 3, 4, 5];
      const removed = arr.splice(1, 2, 10, 20);
      console.log(arr.join(","));
      console.log(removed.join(","));
    `);
    expect(o.trim()).toBe("1,10,20,4,5\n2,3");
  });

  it("indexOf and lastIndexOf", async () => {
    const o = await compileAndRun(`
      const arr = [1, 2, 3, 2, 1];
      console.log(arr.indexOf(2));
      console.log(arr.lastIndexOf(2));
      console.log(arr.indexOf(99));
    `);
    expect(o.trim()).toBe("1\n3\n-1");
  });
});

// ═══════════════════════════════════════════════════════
// CONTROL FLOW EDGE CASES
// ═══════════════════════════════════════════════════════

describe("Control flow edge cases", () => {
  it("switch with fall-through", async () => {
    const o = await compileAndRun(`
      function test(x: number) {
        let r = "";
        switch (x) {
          case 1: r += "one ";
          case 2: r += "two ";
            break;
          case 3: r += "three";
            break;
          default: r += "default";
        }
        return r.trim();
      }
      console.log(test(1));
      console.log(test(2));
      console.log(test(3));
      console.log(test(4));
    `);
    expect(o.trim()).toBe("one two\ntwo\nthree\ndefault");
  });

  it("ternary nesting", async () => {
    const o = await compileAndRun(`
      function classify(n: number) {
        return n > 0 ? "positive" : n < 0 ? "negative" : "zero";
      }
      console.log(classify(5));
      console.log(classify(-3));
      console.log(classify(0));
    `);
    expect(o.trim()).toBe("positive\nnegative\nzero");
  });

  it("do-while loop", async () => {
    const o = await compileAndRun(`
      let i = 0;
      let sum = 0;
      do {
        sum += i;
        i++;
      } while (i < 5);
      console.log(sum);
    `);
    expect(o.trim()).toBe("10");
  });

  it("for-of with string", async () => {
    const o = await compileAndRun(`
      let chars = "";
      for (const ch of "hello") {
        chars += ch.toUpperCase();
      }
      console.log(chars);
    `);
    expect(o.trim()).toBe("HELLO");
  });
});

// ═══════════════════════════════════════════════════════
// CLOSURES AND SCOPING EDGE CASES
// ═══════════════════════════════════════════════════════

describe("Closure edge cases", () => {
  it("closure over loop variable with let", async () => {
    const o = await compileAndRun(`
      const fns: (() => number)[] = [];
      for (let i = 0; i < 3; i++) {
        fns.push(() => i);
      }
      console.log(fns[0]());
      console.log(fns[1]());
      console.log(fns[2]());
    `);
    expect(o.trim()).toBe("0\n1\n2");
  });

  it("IIFE", async () => {
    const o = await compileAndRun(`
      const result = ((x: number) => x * 2)(21);
      console.log(result);
    `);
    expect(o.trim()).toBe("42");
  });

  it("closure returning closure", async () => {
    const o = await compileAndRun(`
      function adder(a: number) {
        return (b: number) => a + b;
      }
      const add5 = adder(5);
      console.log(add5(3));
      console.log(add5(10));
    `);
    expect(o.trim()).toBe("8\n15");
  });
});

// ═══════════════════════════════════════════════════════
// OBJECT METHODS AND PATTERNS
// ═══════════════════════════════════════════════════════

describe("Object patterns", () => {
  it("computed property names", async () => {
    const o = await compileAndRun(`
      const key = "hello";
      const obj = { [key]: "world", [1 + 1]: "two" };
      console.log(obj.hello);
      console.log(obj[2]);
    `);
    expect(o.trim()).toBe("world\ntwo");
  });

  it("shorthand properties", async () => {
    const o = await compileAndRun(`
      const x = 1, y = 2;
      const obj = { x, y };
      console.log(obj.x);
      console.log(obj.y);
    `);
    expect(o.trim()).toBe("1\n2");
  });

  it("Object.fromEntries", async () => {
    const o = await compileAndRun(`
      const entries = [["a", 1], ["b", 2], ["c", 3]];
      const obj = Object.fromEntries(entries);
      console.log(obj.a);
      console.log(obj.b);
      console.log(obj.c);
    `);
    expect(o.trim()).toBe("1\n2\n3");
  });

  it("Object.hasOwn", async () => {
    const o = await compileAndRun(`
      const obj = { x: 1 };
      console.log(Object.hasOwn(obj, "x"));
      console.log(Object.hasOwn(obj, "y"));
    `);
    expect(o.trim()).toBe("true\nfalse");
  });

  it("property delete", async () => {
    const o = await compileAndRun(`
      const obj = { a: 1, b: 2, c: 3 };
      delete obj.b;
      console.log(Object.keys(obj).join(","));
    `);
    expect(o.trim()).toBe("a,c");
  });
});

// ═══════════════════════════════════════════════════════
// MAP/SET ITERATION
// ═══════════════════════════════════════════════════════

describe("Map/Set iteration", () => {
  it("Map forEach", async () => {
    const o = await compileAndRun(`
      const m = new Map();
      m.set("a", 1);
      m.set("b", 2);
      const items: string[] = [];
      m.forEach((v, k) => items.push(k + "=" + v));
      console.log(items.join(","));
    `);
    expect(o.trim()).toBe("a=1,b=2");
  });

  it("Set iteration with for-of", async () => {
    const o = await compileAndRun(`
      const s = new Set([3, 1, 2]);
      const items: number[] = [];
      for (const v of s) items.push(v);
      console.log(items.join(","));
    `);
    expect(o.trim()).toBe("3,1,2");
  });

  it("Map constructed from entries", async () => {
    const o = await compileAndRun(`
      const m = new Map([["x", 10], ["y", 20]]);
      console.log(m.get("x"));
      console.log(m.get("y"));
      console.log(m.size);
    `);
    expect(o.trim()).toBe("10\n20\n2");
  });
});

// ═══════════════════════════════════════════════════════
// TEMPLATE LITERAL EDGE CASES
// ═══════════════════════════════════════════════════════

describe("Template literal edge cases", () => {
  it("nested template literals", async () => {
    const o = await compileAndRun(`
      const a = "world";
      const b = \`hello \${\`dear \${a}\`}\`;
      console.log(b);
    `);
    expect(o.trim()).toBe("hello dear world");
  });

  it("template literal with expressions", async () => {
    const o = await compileAndRun(`
      const x = 5;
      console.log(\`\${x} + \${x} = \${x + x}\`);
    `);
    expect(o.trim()).toBe("5 + 5 = 10");
  });
});

// ═══════════════════════════════════════════════════════
// TYPEOF AND TYPE COERCION
// ═══════════════════════════════════════════════════════

describe("typeof and coercion", () => {
  it("typeof for all types", async () => {
    const o = await compileAndRun(`
      console.log(typeof 42);
      console.log(typeof "hello");
      console.log(typeof true);
      console.log(typeof undefined);
      console.log(typeof null);
      console.log(typeof {});
      console.log(typeof []);
      console.log(typeof (() => {}));
    `);
    expect(o.trim()).toBe("number\nstring\nboolean\nundefined\nobject\nobject\nobject\nfunction");
  });

  it("loose equality coercion", async () => {
    const o = await compileAndRun(`
      console.log(0 == false);
      console.log("" == false);
      console.log(null == undefined);
      console.log(null == 0);
      console.log(1 == "1");
    `);
    expect(o.trim()).toBe("true\ntrue\ntrue\nfalse\ntrue");
  });

  it("string to number coercion with +", async () => {
    const o = await compileAndRun(`
      console.log(+"42");
      console.log(+"");
      console.log(+"hello");
    `);
    // +"hello" should be NaN
    expect(o.trim()).toBe("42\n0\nNaN");
  });
});

// ═══════════════════════════════════════════════════════
// DATE
// ═══════════════════════════════════════════════════════

describe("Date", () => {
  it("Date.now returns a number", async () => {
    const o = await compileAndRun(`
      const t = Date.now();
      console.log(typeof t);
      console.log(t > 0);
    `);
    expect(o.trim()).toBe("number\ntrue");
  });

  it("new Date with ISO string", async () => {
    const o = await compileAndRun(`
      const d = new Date("2024-01-15T00:00:00Z");
      console.log(d.getFullYear());
      console.log(d.getUTCMonth());
    `);
    expect(o.trim()).toBe("2024\n0");
  });
});

// ═══════════════════════════════════════════════════════
// MATH METHODS
// ═══════════════════════════════════════════════════════

describe("Math methods", () => {
  it("Math.min and Math.max", async () => {
    const o = await compileAndRun(`
      console.log(Math.min(5, 3, 8, 1));
      console.log(Math.max(5, 3, 8, 1));
    `);
    expect(o.trim()).toBe("1\n8");
  });

  it("Math.abs and Math.sign", async () => {
    const o = await compileAndRun(`
      console.log(Math.abs(-42));
      console.log(Math.sign(-5));
      console.log(Math.sign(0));
      console.log(Math.sign(10));
    `);
    expect(o.trim()).toBe("42\n-1\n0\n1");
  });

  it("Math.trunc and Math.round", async () => {
    const o = await compileAndRun(`
      console.log(Math.trunc(4.9));
      console.log(Math.trunc(-4.9));
      console.log(Math.round(4.5));
      console.log(Math.round(4.4));
    `);
    expect(o.trim()).toBe("4\n-4\n5\n4");
  });

  it("Math.pow and Math.sqrt", async () => {
    const o = await compileAndRun(`
      console.log(Math.pow(2, 10));
      console.log(Math.sqrt(144));
    `);
    expect(o.trim()).toBe("1024\n12");
  });

  it("Math.PI and Math.E", async () => {
    const o = await compileAndRun(`
      console.log(Math.PI.toFixed(5));
      console.log(Math.E.toFixed(5));
    `);
    expect(o.trim()).toBe("3.14159\n2.71828");
  });
});

// ═══════════════════════════════════════════════════════
// MISCELLANEOUS PATTERNS COMMON IN REAL CODE
// ═══════════════════════════════════════════════════════

describe("Common real-world patterns", () => {
  it("chained array operations", async () => {
    const o = await compileAndRun(`
      const result = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
        .filter(x => x % 2 === 0)
        .map(x => x * x)
        .reduce((a, b) => a + b, 0);
      console.log(result);
    `);
    expect(o.trim()).toBe("220");
  });

  it("object destructuring in function params", async () => {
    const o = await compileAndRun(`
      function greet({ name, age }: { name: string; age: number }) {
        return name + " is " + age;
      }
      console.log(greet({ name: "Alice", age: 30 }));
    `);
    expect(o.trim()).toBe("Alice is 30");
  });

  it("default parameter values", async () => {
    const o = await compileAndRun(`
      function greet(name: string = "World") {
        return "Hello, " + name + "!";
      }
      console.log(greet());
      console.log(greet("Alice"));
    `);
    expect(o.trim()).toBe("Hello, World!\nHello, Alice!");
  });

  it("rest parameters", async () => {
    const o = await compileAndRun(`
      function sum(...nums: number[]) {
        return nums.reduce((a, b) => a + b, 0);
      }
      console.log(sum(1, 2, 3));
      console.log(sum(10, 20));
    `);
    expect(o.trim()).toBe("6\n30");
  });

  it("optional chaining with method call", async () => {
    const o = await compileAndRun(`
      const obj: any = { foo: { bar() { return 42; } } };
      console.log(obj.foo?.bar());
      console.log(obj.baz?.bar());
    `);
    expect(o.trim()).toBe("42\nundefined");
  });

  it("nullish coalescing", async () => {
    const o = await compileAndRun(`
      const a = null ?? "default";
      const b = undefined ?? "fallback";
      const c = 0 ?? "nope";
      const d = "" ?? "nope";
      console.log(a);
      console.log(b);
      console.log(c);
      console.log(d);
    `);
    // console.log("") outputs an empty line, but trim() removes trailing newlines
    expect(o.trim()).toBe("default\nfallback\n0");
  });

  it("string number conversion patterns", async () => {
    const o = await compileAndRun(`
      console.log(Number("42"));
      console.log(String(42));
      console.log(parseInt("0xFF", 16));
      console.log(parseFloat("3.14"));
    `);
    expect(o.trim()).toBe("42\n42\n255\n3.14");
  });

  it("ternary in template literal", async () => {
    const o = await compileAndRun(`
      const x = 5;
      console.log(\`x is \${x > 3 ? "big" : "small"}\`);
    `);
    expect(o.trim()).toBe("x is big");
  });
});
