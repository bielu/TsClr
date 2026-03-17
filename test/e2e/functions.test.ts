import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("Functions", () => {
  it("function declaration", async () => {
    const output = await compileAndRun(`
      function greet(name) {
        return "Hello, " + name + "!";
      }
      console.log(greet("World"));
    `);
    expect(output.trim()).toBe("Hello, World!");
  });

  it("function with multiple params", async () => {
    const output = await compileAndRun(`
      function add(a, b) {
        return a + b;
      }
      console.log(add(3, 4));
    `);
    expect(output.trim()).toBe("7");
  });

  it("arrow function expression", async () => {
    const output = await compileAndRun(`
      const double = (x) => x * 2;
      console.log(double(21));
    `);
    expect(output.trim()).toBe("42");
  });

  it("arrow function with block body", async () => {
    const output = await compileAndRun(`
      const add = (a, b) => {
        const result = a + b;
        return result;
      };
      console.log(add(10, 32));
    `);
    expect(output.trim()).toBe("42");
  });

  it("function as argument (callback)", async () => {
    const output = await compileAndRun(`
      function apply(fn, value) {
        return fn(value);
      }
      const result = apply((x) => x * 3, 14);
      console.log(result);
    `);
    expect(output.trim()).toBe("42");
  });

  it("default parameter", async () => {
    const output = await compileAndRun(`
      function greet(name = "World") {
        return "Hello, " + name + "!";
      }
      console.log(greet());
      console.log(greet("TypeScript"));
    `);
    expect(output.trim()).toBe("Hello, World!\nHello, TypeScript!");
  });

  it("recursive function", async () => {
    const output = await compileAndRun(`
      function factorial(n) {
        if (n <= 1) return 1;
        return n * factorial(n - 1);
      }
      console.log(factorial(5));
    `);
    expect(output.trim()).toBe("120");
  });

  it("nested function", async () => {
    const output = await compileAndRun(`
      function outer() {
        function inner() {
          return "from inner";
        }
        return inner();
      }
      console.log(outer());
    `);
    expect(output.trim()).toBe("from inner");
  });
});

describe("Objects", () => {
  it("object literal with property access", async () => {
    const output = await compileAndRun(`
      const obj = { name: "Alice", age: 30 };
      console.log(obj.name);
      console.log(obj.age);
    `);
    expect(output.trim()).toBe("Alice\n30");
  });

  it("object property assignment", async () => {
    const output = await compileAndRun(`
      const obj = { x: 1 };
      obj.x = 42;
      console.log(obj.x);
    `);
    expect(output.trim()).toBe("42");
  });

  it("nested object", async () => {
    const output = await compileAndRun(`
      const obj = { inner: { value: "deep" } };
      console.log(obj.inner.value);
    `);
    expect(output.trim()).toBe("deep");
  });
});

describe("Arrays", () => {
  it("array literal and index access", async () => {
    const output = await compileAndRun(`
      const arr = [10, 20, 30];
      console.log(arr[0]);
      console.log(arr[1]);
      console.log(arr[2]);
    `);
    expect(output.trim()).toBe("10\n20\n30");
  });

  it("array length", async () => {
    const output = await compileAndRun(`
      const arr = [1, 2, 3, 4, 5];
      console.log(arr.length);
    `);
    expect(output.trim()).toBe("5");
  });

  it("array push", async () => {
    const output = await compileAndRun(`
      const arr = [1, 2];
      arr.push(3);
      console.log(arr.length);
      console.log(arr[2]);
    `);
    expect(output.trim()).toBe("3\n3");
  });

  it("array map", async () => {
    const output = await compileAndRun(`
      const arr = [1, 2, 3];
      const doubled = arr.map((x) => x * 2);
      console.log(doubled[0]);
      console.log(doubled[1]);
      console.log(doubled[2]);
    `);
    expect(output.trim()).toBe("2\n4\n6");
  });

  it("array filter", async () => {
    const output = await compileAndRun(`
      const arr = [1, 2, 3, 4, 5];
      const evens = arr.filter((x) => x % 2 === 0);
      console.log(evens.length);
      console.log(evens[0]);
      console.log(evens[1]);
    `);
    expect(output.trim()).toBe("2\n2\n4");
  });

  it("for..of loop", async () => {
    const output = await compileAndRun(`
      const arr = [10, 20, 30];
      for (const item of arr) {
        console.log(item);
      }
    `);
    expect(output.trim()).toBe("10\n20\n30");
  });

  it("array reduce", async () => {
    const output = await compileAndRun(`
      const arr = [1, 2, 3, 4, 5];
      const sum = arr.reduce((acc, x) => acc + x, 0);
      console.log(sum);
    `);
    expect(output.trim()).toBe("15");
  });
});

describe("Math", () => {
  it("Math.max", async () => {
    const output = await compileAndRun(`console.log(Math.max(1, 5, 3));`);
    expect(output.trim()).toBe("5");
  });

  it("Math.floor", async () => {
    const output = await compileAndRun(`console.log(Math.floor(3.7));`);
    expect(output.trim()).toBe("3");
  });

  it("Math.abs", async () => {
    const output = await compileAndRun(`console.log(Math.abs(-42));`);
    expect(output.trim()).toBe("42");
  });

  it("Math.PI", async () => {
    const output = await compileAndRun(`console.log(Math.floor(Math.PI * 100));`);
    expect(output.trim()).toBe("314");
  });
});

describe("Error handling", () => {
  it("try/catch", async () => {
    const output = await compileAndRun(`
      try {
        throw "error!";
      } catch (e) {
        console.log("caught: " + e);
      }
    `);
    expect(output.trim()).toBe("caught: error!");
  });

  it("try/catch/finally", async () => {
    const output = await compileAndRun(`
      try {
        console.log("try");
        throw "oops";
      } catch (e) {
        console.log("catch");
      } finally {
        console.log("finally");
      }
    `);
    expect(output.trim()).toBe("try\ncatch\nfinally");
  });
});
