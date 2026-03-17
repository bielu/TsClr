import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("Switch statement", () => {
  it("switch with break", async () => {
    const output = await compileAndRun(`
      function describe(val) {
        switch (val) {
          case 1: return "one";
          case 2: return "two";
          case 3: return "three";
          default: return "other";
        }
      }
      console.log(describe(2));
      console.log(describe(99));
    `);
    expect(output.trim()).toBe("two\nother");
  });
});

describe("Do-while loop", () => {
  it("basic do-while", async () => {
    const output = await compileAndRun(`
      let i = 0;
      do {
        console.log(i);
        i = i + 1;
      } while (i < 3);
    `);
    expect(output.trim()).toBe("0\n1\n2");
  });
});

describe("Nullish coalescing", () => {
  it("?? operator", async () => {
    const output = await compileAndRun(`
      const a = null ?? "default";
      const b = undefined ?? "fallback";
      const c = "value" ?? "ignored";
      const d = 0 ?? "not this";
      console.log(a);
      console.log(b);
      console.log(c);
      console.log(d);
    `);
    expect(output.trim()).toBe("default\nfallback\nvalue\n0");
  });
});

describe("Compound assignment", () => {
  it("+= and -= operators", async () => {
    const output = await compileAndRun(`
      let x = 10;
      x += 5;
      console.log(x);
      x -= 3;
      console.log(x);
      x *= 2;
      console.log(x);
    `);
    expect(output.trim()).toBe("15\n12\n24");
  });
});

describe("String + number coercion", () => {
  it("auto-coerces number to string in concatenation", async () => {
    const output = await compileAndRun(`
      console.log("count: " + 42);
      console.log(1 + "2");
      console.log("" + true);
    `);
    expect(output.trim()).toBe("count: 42\n12\ntrue");
  });
});

describe("Type coercion edge cases", () => {
  it("== coercion", async () => {
    const output = await compileAndRun(`
      console.log(0 == false);
      console.log("" == false);
      console.log(null == undefined);
      console.log(null == 0);
    `);
    expect(output.trim()).toBe("true\ntrue\ntrue\nfalse");
  });
});

describe("Nested function calls", () => {
  it("chained method calls on arrays", async () => {
    const output = await compileAndRun(`
      const result = [1, 2, 3, 4, 5]
        .filter((x) => x % 2 !== 0)
        .map((x) => x * 10)
        .reduce((sum, x) => sum + x, 0);
      console.log(result);
    `);
    expect(output.trim()).toBe("90");
  });
});

describe("Object methods", () => {
  it("method using this", async () => {
    const output = await compileAndRun(`
      const person = {
        name: "Alice",
        age: 30,
        greet() {
          return "Hi, I'm " + this.name + " and I'm " + this.age;
        }
      };
      console.log(person.greet());
    `);
    expect(output.trim()).toBe("Hi, I'm Alice and I'm 30");
  });
});

describe("Error types", () => {
  it("throw Error object", async () => {
    const output = await compileAndRun(`
      try {
        throw new Error("something broke");
      } catch (e) {
        console.log(e.message);
      }
    `);
    expect(output.trim()).toBe("something broke");
  });

  it("Error has name and toString", async () => {
    const output = await compileAndRun(`
      const e = new TypeError("bad type");
      console.log(e.name);
      console.log(e.message);
    `);
    expect(output.trim()).toBe("TypeError\nbad type");
  });

  it("instanceof Error", async () => {
    const output = await compileAndRun(`
      const e = new Error("oops");
      console.log(e instanceof Error);
    `);
    expect(output.trim()).toBe("true");
  });
});

describe("Fibonacci", () => {
  it("computes fibonacci recursively", async () => {
    const output = await compileAndRun(`
      function fib(n) {
        if (n <= 1) return n;
        return fib(n - 1) + fib(n - 2);
      }
      console.log(fib(10));
    `);
    expect(output.trim()).toBe("55");
  });
});

describe("Higher-order functions", () => {
  it("compose functions", async () => {
    const output = await compileAndRun(`
      function compose(f, g) {
        return (x) => f(g(x));
      }
      const double = (x) => x * 2;
      const addOne = (x) => x + 1;
      const doubleThenAddOne = compose(addOne, double);
      console.log(doubleThenAddOne(5));
    `);
    expect(output.trim()).toBe("11");
  });
});

describe("Object literal with complex property values", () => {
  it("call expression as property value", async () => {
    const output = await compileAndRun(`
      function double(x: number): number { return x * 2; }
      const obj = { value: double(21) };
      console.log(obj.value);
    `);
    expect(output.trim()).toBe("42");
  });

  it("method call as property value (JSON.stringify)", async () => {
    const output = await compileAndRun(`
      const obj = { data: JSON.stringify({ a: 1, b: 2 }) };
      console.log(obj.data);
    `);
    expect(output.trim()).toBe('{"a":1,"b":2}');
  });

  it("nested object literal as property value with call values", async () => {
    const output = await compileAndRun(`
      function tag(s: string): string { return "[" + s + "]"; }
      const obj = {
        meta: { label: tag("hello"), count: [1, 2, 3].length },
        body: JSON.stringify({ x: 1 }),
      };
      console.log(obj.meta.label);
      console.log(obj.meta.count);
      console.log(obj.body);
    `);
    expect(output.trim()).toBe('[hello]\n3\n{"x":1}');
  });

  it("deeply nested object with call in innermost value", async () => {
    const output = await compileAndRun(`
      const result = {
        level1: {
          level2: {
            value: Math.max(10, 20, 30),
          },
        },
      };
      console.log(result.level1.level2.value);
    `);
    expect(output.trim()).toBe("30");
  });

  it("new expression as property value", async () => {
    const output = await compileAndRun(`
      const obj = { re: new RegExp("hello", "i") };
      console.log(obj.re.test("Hello World"));
    `);
    expect(output.trim()).toBe("true");
  });

  it("array literal with calls as property value", async () => {
    const output = await compileAndRun(`
      const obj = { items: [Math.min(5, 3), Math.max(5, 3)] };
      console.log(obj.items[0]);
      console.log(obj.items[1]);
    `);
    expect(output.trim()).toBe("3\n5");
  });
});
