/**
 * Compatibility probe tests — round 2.
 * Tests for ToPrimitive, wrapper objects, and other fixes.
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("ToPrimitive wrapper objects", () => {
  it("new Boolean(true) + 1", async () => {
    const o = await compileAndRun(`console.log(new Boolean(true) + 1);`);
    expect(o.trim()).toBe("2");
  });

  it("1 + new Boolean(true)", async () => {
    const o = await compileAndRun(`console.log(1 + new Boolean(true));`);
    expect(o.trim()).toBe("2");
  });

  it("new Number(5) + 3", async () => {
    const o = await compileAndRun(`console.log(new Number(5) + 3);`);
    expect(o.trim()).toBe("8");
  });

  it("new Number(5) + '!'", async () => {
    const o = await compileAndRun(`console.log(new Number(5) + "!");`);
    expect(o.trim()).toBe("5!");
  });

  it("new String('hello') + ' world'", async () => {
    const o = await compileAndRun(`console.log(new String("hello") + " world");`);
    expect(o.trim()).toBe("hello world");
  });

  it("typeof wrapper objects", async () => {
    const o = await compileAndRun(`
      console.log(typeof new Boolean(true));
      console.log(typeof new Number(5));
      console.log(typeof new String("hi"));
    `);
    expect(o.trim()).toBe("object\nobject\nobject");
  });

  it("boolean + boolean coercion", async () => {
    const o = await compileAndRun(`console.log(true + true);`);
    expect(o.trim()).toBe("2");
  });

  it("new Boolean(true) + new Number(1)", async () => {
    const o = await compileAndRun(`console.log(new Boolean(true) + new Number(1));`);
    expect(o.trim()).toBe("2");
  });
});

describe("OrdinaryToPrimitive hint ordering", () => {
  it("default hint tries valueOf first", async () => {
    const o = await compileAndRun(`
      const obj = {
        valueOf() { return 42; },
        toString() { return "str"; }
      };
      console.log(obj + 0);
    `);
    expect(o.trim()).toBe("42");
  });

  it("string hint tries toString first", async () => {
    const o = await compileAndRun(`
      const obj = {
        valueOf() { return 42; },
        toString() { return "str"; }
      };
      console.log(\`\${obj}\`);
    `);
    expect(o.trim()).toBe("str");
  });
});

describe("String.replace with function replacer", () => {
  it("replace with function arg (string search)", async () => {
    const o = await compileAndRun(`
      const result = "ab".replace("b", function(match) { return match.toUpperCase(); });
      console.log(result);
    `);
    expect(o.trim()).toBe("aB");
  });

  it("replace function receives correct args", async () => {
    const o = await compileAndRun(`
      "hello world".replace("world", function(match, offset, str) {
        console.log(match);
        console.log(offset);
        console.log(str);
      });
    `);
    expect(o.trim()).toBe("world\n6\nhello world");
  });
});

describe("Implicit constructor inheritance", () => {
  it("subclass without constructor inherits parent args", async () => {
    const o = await compileAndRun(`
      class Base {
        constructor(public value: number) {}
      }
      class Child extends Base {}
      const c = new Child(42);
      console.log(c.value);
    `);
    expect(o.trim()).toBe("42");
  });

  it("multi-level inheritance without constructors", async () => {
    const o = await compileAndRun(`
      class A {
        constructor(public x: number) {}
      }
      class B extends A {}
      class C extends B {}
      const c = new C(99);
      console.log(c.x);
    `);
    expect(o.trim()).toBe("99");
  });
});

describe("Prototype method access (super.method)", () => {
  it("super.method() in overridden method", async () => {
    const o = await compileAndRun(`
      class Base {
        greet() { return "hello"; }
      }
      class Child extends Base {
        greet() { return super.greet() + " world"; }
      }
      console.log(new Child().greet());
    `);
    expect(o.trim()).toBe("hello world");
  });
});

describe("Error subclass with super()", () => {
  it("custom error preserves message and code", async () => {
    const o = await compileAndRun(`
      class HttpError extends Error {
        constructor(public status: number, message: string) {
          super(message);
          this.name = "HttpError";
        }
      }
      const e = new HttpError(404, "Not Found");
      console.log(e.name);
      console.log(e.message);
      console.log(e.status);
      console.log(e instanceof Error);
    `);
    expect(o.trim()).toBe("HttpError\nNot Found\n404\ntrue");
  });
});

describe("Switch fall-through", () => {
  it("case without break falls through", async () => {
    const o = await compileAndRun(`
      let r = "";
      const x = 1;
      switch (x) {
        case 1: r += "a";
        case 2: r += "b"; break;
        case 3: r += "c"; break;
      }
      console.log(r);
    `);
    expect(o.trim()).toBe("ab");
  });

  it("multiple fall-throughs", async () => {
    const o = await compileAndRun(`
      let r = "";
      const x = 1;
      switch (x) {
        case 1: r += "a";
        case 2: r += "b";
        case 3: r += "c"; break;
        case 4: r += "d"; break;
      }
      console.log(r);
    `);
    expect(o.trim()).toBe("abc");
  });
});

describe("Date UTC methods", () => {
  it("getUTCFullYear and getUTCMonth", async () => {
    const o = await compileAndRun(`
      const d = new Date("2024-06-15T00:00:00Z");
      console.log(d.getUTCFullYear());
      console.log(d.getUTCMonth());
      console.log(d.getUTCDate());
    `);
    expect(o.trim()).toBe("2024\n5\n15");
  });
});
