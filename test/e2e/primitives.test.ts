import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("Primitives & console.log", () => {
  it("prints a string", async () => {
    const output = await compileAndRun(`console.log("Hello, World!");`);
    expect(output.trim()).toBe("Hello, World!");
  });

  it("prints a number", async () => {
    const output = await compileAndRun(`console.log(42);`);
    expect(output.trim()).toBe("42");
  });

  it("prints a boolean", async () => {
    const output = await compileAndRun(`console.log(true);`);
    expect(output.trim()).toBe("true");
  });

  it("prints null", async () => {
    const output = await compileAndRun(`console.log(null);`);
    expect(output.trim()).toBe("null");
  });

  it("prints undefined", async () => {
    const output = await compileAndRun(`console.log(undefined);`);
    expect(output.trim()).toBe("undefined");
  });

  it("prints multiple arguments", async () => {
    const output = await compileAndRun(`console.log("hello", "world");`);
    expect(output.trim()).toBe("hello world");
  });
});

describe("Variables", () => {
  it("const declaration", async () => {
    const output = await compileAndRun(`
      const x = "hello";
      console.log(x);
    `);
    expect(output.trim()).toBe("hello");
  });

  it("let declaration and reassignment", async () => {
    const output = await compileAndRun(`
      let x = 1;
      x = 2;
      console.log(x);
    `);
    expect(output.trim()).toBe("2");
  });

  it("multiple declarations", async () => {
    const output = await compileAndRun(`
      const a = "hello";
      const b = "world";
      console.log(a);
      console.log(b);
    `);
    expect(output.trim()).toBe("hello\nworld");
  });
});

describe("Operators", () => {
  it("arithmetic: addition", async () => {
    const output = await compileAndRun(`console.log(1 + 2);`);
    expect(output.trim()).toBe("3");
  });

  it("arithmetic: subtraction", async () => {
    const output = await compileAndRun(`console.log(10 - 3);`);
    expect(output.trim()).toBe("7");
  });

  it("arithmetic: multiplication", async () => {
    const output = await compileAndRun(`console.log(6 * 7);`);
    expect(output.trim()).toBe("42");
  });

  it("arithmetic: division", async () => {
    const output = await compileAndRun(`console.log(10 / 4);`);
    expect(output.trim()).toBe("2.5");
  });

  it("string concatenation via +", async () => {
    const output = await compileAndRun(`console.log("hello" + " " + "world");`);
    expect(output.trim()).toBe("hello world");
  });

  it("comparison operators", async () => {
    const output = await compileAndRun(`
      console.log(1 < 2);
      console.log(2 > 1);
      console.log(1 === 1);
      console.log(1 !== 2);
    `);
    expect(output.trim()).toBe("true\ntrue\ntrue\ntrue");
  });

  it("typeof operator", async () => {
    const output = await compileAndRun(`
      console.log(typeof 42);
      console.log(typeof "hello");
      console.log(typeof true);
      console.log(typeof undefined);
    `);
    expect(output.trim()).toBe("number\nstring\nboolean\nundefined");
  });
});

describe("Control flow", () => {
  it("if/else", async () => {
    const output = await compileAndRun(`
      const x = 10;
      if (x > 5) {
        console.log("big");
      } else {
        console.log("small");
      }
    `);
    expect(output.trim()).toBe("big");
  });

  it("while loop", async () => {
    const output = await compileAndRun(`
      let i = 0;
      while (i < 3) {
        console.log(i);
        i = i + 1;
      }
    `);
    expect(output.trim()).toBe("0\n1\n2");
  });

  it("for loop", async () => {
    const output = await compileAndRun(`
      for (let i = 0; i < 3; i++) {
        console.log(i);
      }
    `);
    expect(output.trim()).toBe("0\n1\n2");
  });

  it("ternary operator", async () => {
    const output = await compileAndRun(`
      const x = true ? "yes" : "no";
      console.log(x);
    `);
    expect(output.trim()).toBe("yes");
  });

  it("logical && and ||", async () => {
    const output = await compileAndRun(`
      console.log(true && "hello");
      console.log(false || "world");
    `);
    expect(output.trim()).toBe("hello\nworld");
  });
});

describe("Template literals", () => {
  it("basic interpolation", async () => {
    const output = await compileAndRun(
      "const name = \"World\";\nconsole.log(`Hello, ${name}!`);"
    );
    expect(output.trim()).toBe("Hello, World!");
  });
});
