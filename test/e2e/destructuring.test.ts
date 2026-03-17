import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("Object destructuring", () => {
  it("basic object destructuring", async () => {
    const output = await compileAndRun(`
      const obj = { x: 1, y: 2, z: 3 };
      const { x, y, z } = obj;
      console.log(x);
      console.log(y);
      console.log(z);
    `);
    expect(output.trim()).toBe("1\n2\n3");
  });

  it("destructuring with rename", async () => {
    const output = await compileAndRun(`
      const obj = { name: "Alice", age: 30 };
      const { name: personName, age: personAge } = obj;
      console.log(personName);
      console.log(personAge);
    `);
    expect(output.trim()).toBe("Alice\n30");
  });

  it("destructuring with defaults", async () => {
    const output = await compileAndRun(`
      const obj = { a: 1 };
      const { a, b = 42 } = obj;
      console.log(a);
      console.log(b);
    `);
    expect(output.trim()).toBe("1\n42");
  });

  it("nested destructuring", async () => {
    const output = await compileAndRun(`
      const obj = { inner: { value: "deep" } };
      const { inner: { value } } = obj;
      console.log(value);
    `);
    expect(output.trim()).toBe("deep");
  });

  it("destructuring in function params", async () => {
    const output = await compileAndRun(`
      function greet({ name, greeting = "Hello" }) {
        return greeting + ", " + name + "!";
      }
      console.log(greet({ name: "World" }));
      console.log(greet({ name: "Alice", greeting: "Hi" }));
    `);
    expect(output.trim()).toBe("Hello, World!\nHi, Alice!");
  });
});

describe("Array destructuring", () => {
  it("basic array destructuring", async () => {
    const output = await compileAndRun(`
      const arr = [10, 20, 30];
      const [a, b, c] = arr;
      console.log(a);
      console.log(b);
      console.log(c);
    `);
    expect(output.trim()).toBe("10\n20\n30");
  });

  it("array destructuring with skip", async () => {
    const output = await compileAndRun(`
      const [a, , c] = [1, 2, 3];
      console.log(a);
      console.log(c);
    `);
    expect(output.trim()).toBe("1\n3");
  });

  it.skip("array destructuring with rest", async () => {
    const output = await compileAndRun(`
      const [first, ...rest] = [1, 2, 3, 4, 5];
      console.log(first);
      console.log(rest.length);
      console.log(rest[0]);
    `);
    expect(output.trim()).toBe("1\n4\n2");
  });

  it.skip("swap via destructuring (needs destructuring assignment)", async () => {
    const output = await compileAndRun(`
      let a = 1;
      let b = 2;
      [a, b] = [b, a];
      console.log(a);
      console.log(b);
    `);
    expect(output.trim()).toBe("2\n1");
  });
});

describe("Rest parameters and spread", () => {
  it("rest parameters", async () => {
    const output = await compileAndRun(`
      function sum(...nums) {
        let total = 0;
        for (const n of nums) {
          total = total + n;
        }
        return total;
      }
      console.log(sum(1, 2, 3, 4, 5));
    `);
    expect(output.trim()).toBe("15");
  });

  it("spread in function call", async () => {
    const output = await compileAndRun(`
      function add(a, b, c) {
        return a + b + c;
      }
      const nums = [1, 2, 3];
      console.log(add(...nums));
    `);
    expect(output.trim()).toBe("6");
  });
});

describe("Optional chaining", () => {
  it("optional property access", async () => {
    const output = await compileAndRun(`
      const obj = { a: { b: { c: 42 } } };
      console.log(obj?.a?.b?.c);
      console.log(obj?.x?.y?.z);
    `);
    expect(output.trim()).toBe("42\nundefined");
  });

  it.skip("optional method call (needs optional call)", async () => {
    const output = await compileAndRun(`
      const obj = {
        greet() { return "hello"; }
      };
      console.log(obj.greet?.());
      console.log(obj.missing?.());
    `);
    expect(output.trim()).toBe("hello\nundefined");
  });
});

describe("Operators", () => {
  it("in operator", async () => {
    const output = await compileAndRun(`
      const obj = { x: 1, y: 2 };
      console.log("x" in obj);
      console.log("z" in obj);
    `);
    expect(output.trim()).toBe("true\nfalse");
  });

  it("delete operator", async () => {
    const output = await compileAndRun(`
      const obj = { x: 1, y: 2 };
      delete obj.x;
      console.log("x" in obj);
      console.log("y" in obj);
    `);
    expect(output.trim()).toBe("false\ntrue");
  });

  it("nullish assignment operators", async () => {
    const output = await compileAndRun(`
      let a = null;
      a ??= 42;
      console.log(a);
      let b = 10;
      b ??= 99;
      console.log(b);
      let c = 0;
      c ||= 5;
      console.log(c);
      let d = 1;
      d &&= 2;
      console.log(d);
    `);
    expect(output.trim()).toBe("42\n10\n5\n2");
  });
});

describe("Enums", () => {
  it("numeric enum", async () => {
    const output = await compileAndRun(`
      enum Direction {
        Up,
        Down,
        Left,
        Right
      }
      console.log(Direction.Up);
      console.log(Direction.Right);
      console.log(Direction[0]);
    `);
    expect(output.trim()).toBe("0\n3\nUp");
  });

  it("string enum", async () => {
    const output = await compileAndRun(`
      enum Color {
        Red = "RED",
        Green = "GREEN",
        Blue = "BLUE"
      }
      console.log(Color.Red);
      console.log(Color.Green);
    `);
    expect(output.trim()).toBe("RED\nGREEN");
  });
});

describe("For-in loop", () => {
  it("iterates object keys", async () => {
    const output = await compileAndRun(`
      const obj = { a: 1, b: 2, c: 3 };
      const keys = [];
      for (const key in obj) {
        keys.push(key);
      }
      console.log(keys.join(","));
    `);
    expect(output.trim()).toBe("a,b,c");
  });
});

describe("Getters and setters", () => {
  it("class getter and setter", async () => {
    const output = await compileAndRun(`
      class Temperature {
        _celsius = 0;
        get fahrenheit() {
          return this._celsius * 9 / 5 + 32;
        }
        set fahrenheit(f) {
          this._celsius = (f - 32) * 5 / 9;
        }
      }
      const t = new Temperature();
      t.fahrenheit = 212;
      console.log(t._celsius);
      console.log(t.fahrenheit);
    `);
    expect(output.trim()).toBe("100\n212");
  });

  it("object literal getter/setter", async () => {
    const output = await compileAndRun(`
      const obj = {
        _val: 0,
        get value() { return this._val; },
        set value(v) { this._val = v * 2; }
      };
      obj.value = 5;
      console.log(obj.value);
      console.log(obj._val);
    `);
    expect(output.trim()).toBe("10\n10");
  });
});

describe("Private fields", () => {
  it("basic private field", async () => {
    const output = await compileAndRun(`
      class Counter {
        #count = 0;
        increment() { this.#count = this.#count + 1; }
        getCount() { return this.#count; }
      }
      const c = new Counter();
      c.increment();
      c.increment();
      c.increment();
      console.log(c.getCount());
    `);
    expect(output.trim()).toBe("3");
  });
});
