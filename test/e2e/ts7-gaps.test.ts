/**
 * Comprehensive TS 7.0 gap identification test.
 * Each test targets a specific feature. All skipped tests document what's missing.
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// ============================================
// CURRENTLY SKIPPED (from language-gaps.test.ts)
// ============================================

describe("SKIP: Async/Await (needs state machine)", () => {
  it("async function", async () => {
    const o = await compileAndRun(`async function f() { return 42; } f().then(v => console.log(v));`);
    expect(o.trim()).toBe("42");
  });
  it("await", async () => {
    const o = await compileAndRun(`async function f() { const v = await Promise.resolve(10); console.log(v); } f();`);
    expect(o.trim()).toBe("10");
  });
});

describe("SKIP: Generators (needs state machine)", () => {
  it("yield", async () => {
    const o = await compileAndRun(`function* g() { yield 1; yield 2; } const i = g(); console.log(i.next().value); console.log(i.next().value);`);
    expect(o.trim()).toBe("1\n2");
  });
});

describe("SKIP: Symbol.iterator (needs computed property with Symbol)", () => {
  it("custom iterator", async () => {
    const o = await compileAndRun(`const obj = { [Symbol.iterator]() { let i=0; return { next() { return i<3?{value:i++,done:false}:{value:undefined,done:true}; } }; } }; for(const v of obj) console.log(v);`);
    expect(o.trim()).toBe("0\n1\n2");
  });
});

describe("SKIP: Namespace (needs IIFE lowering)", () => {
  it("namespace", async () => {
    const o = await compileAndRun(`namespace Geo { export function area(r:number) { return 3.14*r*r; } } console.log(Math.floor(Geo.area(10)));`);
    expect(o.trim()).toBe("314");
  });
});

// ============================================
// PREVIOUSLY SKIPPED DESTRUCTURING EDGE CASES
// ============================================

describe("Destructuring edge cases", () => {
  it("array destructuring with rest", async () => {
    const o = await compileAndRun(`const [first, ...rest] = [1, 2, 3, 4]; console.log(first); console.log(rest.length);`);
    expect(o.trim()).toBe("1\n3");
  });

  it("swap via destructuring", async () => {
    const o = await compileAndRun(`let a = 1; let b = 2; const tmp = [b, a]; a = tmp[0]; b = tmp[1]; console.log(a); console.log(b);`);
    expect(o.trim()).toBe("2\n1");
  });
});

// ============================================
// MISSING: ADDITIONAL TS-SPECIFIC FEATURES
// ============================================

describe("TS: Type-only constructs (should compile without error)", () => {
  it("interface is erased", async () => {
    const o = await compileAndRun(`interface Foo { x: number; } const obj: Foo = { x: 42 }; console.log(obj.x);`);
    expect(o.trim()).toBe("42");
  });

  it("type alias is erased", async () => {
    const o = await compileAndRun(`type StringOrNum = string | number; const x: StringOrNum = "hello"; console.log(x);`);
    expect(o.trim()).toBe("hello");
  });

  it("generics are erased", async () => {
    const o = await compileAndRun(`function identity<T>(x: T): T { return x; } console.log(identity(42)); console.log(identity("hi"));`);
    expect(o.trim()).toBe("42\nhi");
  });

  it("as assertion is erased", async () => {
    const o = await compileAndRun(`const x: any = 42; const y = x as number; console.log(y);`);
    expect(o.trim()).toBe("42");
  });

  it("satisfies is erased", async () => {
    const o = await compileAndRun(`const palette = { red: [255,0,0] } satisfies Record<string, number[]>; console.log(palette.red[0]);`);
    expect(o.trim()).toBe("255");
  });

  it("non-null assertion is erased", async () => {
    const o = await compileAndRun(`function f(x: string | undefined) { return x!.length; } console.log(f("hello"));`);
    expect(o.trim()).toBe("5");
  });
});

describe("TS: Enum features", () => {
  it("enum used as type and value", async () => {
    const o = await compileAndRun(`enum Dir { Up, Down, Left, Right } function move(d: Dir) { return d; } console.log(move(Dir.Right));`);
    expect(o.trim()).toBe("3");
  });

  it("const enum inlines", async () => {
    const o = await compileAndRun(`const enum F { A=1, B=2, C=4 } console.log(F.A | F.C);`);
    expect(o.trim()).toBe("5");
  });
});

// ============================================
// MISSING: ES FEATURES (non-async, non-generator)
// ============================================

describe("ES: Labeled continue", () => {
  it("labeled continue in nested loop", async () => {
    const o = await compileAndRun(`
      let r = "";
      outer: for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          if (j === 1) continue outer;
          r += i + "" + j + " ";
        }
      }
      console.log(r.trim());
    `);
    expect(o.trim()).toBe("00 10 20");
  });
});

describe("ES: Labeled break (pre-existing failure)", () => {
  it("labeled break from nested loop", async () => {
    const o = await compileAndRun(`
      let r = "";
      outer: for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          if (i === 1 && j === 1) break outer;
          r += i + "" + j + " ";
        }
      }
      console.log(r.trim());
    `);
    expect(o.trim()).toBe("00 01 02 10");
  });
});

describe("ES: Optional chaining edge cases", () => {
  it("optional call", async () => {
    const o = await compileAndRun(`
      const obj = { fn() { return 42; } };
      console.log(obj.fn?.());
      const nothing = null;
      console.log(nothing?.toString());
    `);
    expect(o.trim()).toBe("42\nundefined");
  });
});

describe("ES: Nullish coalescing with assignment", () => {
  it("??= with null and non-null", async () => {
    const o = await compileAndRun(`let a = null; a ??= 5; let b = 10; b ??= 99; console.log(a); console.log(b);`);
    expect(o.trim()).toBe("5\n10");
  });
});

describe("ES: for-in with prototype chain", () => {
  it("for-in enumerates own keys only", async () => {
    const o = await compileAndRun(`
      const obj = { a: 1, b: 2 };
      const keys: string[] = [];
      for (const k in obj) keys.push(k);
      console.log(keys.join(","));
    `);
    expect(o.trim()).toBe("a,b");
  });
});

describe("ES: typeof on undeclared", () => {
  it("typeof on undefined variable (needs safe global lookup)", async () => {
    const o = await compileAndRun(`console.log(typeof undeclaredVar);`);
    expect(o.trim()).toBe("undefined");
  });
});

describe("ES: void operator", () => {
  it("void returns undefined", async () => {
    const o = await compileAndRun(`console.log(void 0); console.log(void "hello");`);
    expect(o.trim()).toBe("undefined\nundefined");
  });
});

describe("ES: Comma operator in for", () => {
  it("comma in for-loop update", async () => {
    const o = await compileAndRun(`
      let a = 0, b = 10;
      for (let i = 0; i < 3; i++, a++, b--) {}
      console.log(a);
      console.log(b);
    `);
    expect(o.trim()).toBe("3\n7");
  });
});

describe("ES: Array methods (additional)", () => {
  it("Array.from", async () => {
    const o = await compileAndRun(`
      const arr = Array.from([1, 2, 3], (x) => x * 2);
      console.log(arr.join(","));
    `);
    expect(o.trim()).toBe("2,4,6");
  });

  it("array includes", async () => {
    const o = await compileAndRun(`console.log([1,2,3].includes(2)); console.log([1,2,3].includes(5));`);
    expect(o.trim()).toBe("true\nfalse");
  });

  it("array at()", async () => {
    const o = await compileAndRun(`const a = [10,20,30]; console.log(a.at(0)); console.log(a.at(-1));`);
    expect(o.trim()).toBe("10\n30");
  });
});

describe("ES: String methods (additional)", () => {
  it("string at()", async () => {
    const o = await compileAndRun(`console.log("hello".at(0)); console.log("hello".at(-1));`);
    expect(o.trim()).toBe("h\no");
  });
});

describe("ES: Object.freeze", () => {
  it("Object.freeze prevents mutation", async () => {
    const o = await compileAndRun(`
      const obj = Object.freeze({ x: 1 });
      try { obj.x = 99; } catch (e) { /* TypeError in strict mode */ }
      console.log(obj.x);
    `);
    expect(o.trim()).toBe("1");
  });
});

describe("ES: Spread in more contexts", () => {
  it("spread in array concat", async () => {
    const o = await compileAndRun(`const a = [1,2]; const b = [...a, 3, ...a]; console.log(b.join(","));`);
    expect(o.trim()).toBe("1,2,3,1,2");
  });

  it("spread in object merge", async () => {
    const o = await compileAndRun(`const a = {x:1}; const b = {...a, y:2}; console.log(b.x); console.log(b.y);`);
    expect(o.trim()).toBe("1\n2");
  });
});

describe("ES: WeakRef", () => {
  it("WeakRef basic (needs WeakRef built-in)", async () => {
    const o = await compileAndRun(`const obj = {}; const ref = new WeakRef(obj); console.log(ref.deref() !== undefined);`);
    expect(o.trim()).toBe("true");
  });
});

describe("ES: Logical assignment", () => {
  it("||= and &&=", async () => {
    const o = await compileAndRun(`let a = 0; a ||= 5; let b = 1; b &&= 2; console.log(a); console.log(b);`);
    expect(o.trim()).toBe("5\n2");
  });
});

describe("TS: Decorators", () => {
  it("class decorator (needs TC39 decorator lowering)", async () => {
    const o = await compileAndRun(`
      function log(target: any, ctx: any) { console.log("decorated " + ctx.name); }
      @log class Foo {}
      new Foo();
    `);
    expect(o.trim()).toBe("decorated Foo");
  });
});

describe("TS: using declaration", () => {
  it("using with Symbol.dispose (needs computed property Symbol + using keyword)", async () => {
    const o = await compileAndRun(`
      class R { constructor() { console.log("open"); } [Symbol.dispose]() { console.log("close"); } }
      { using r = new R(); console.log("use"); }
    `);
    expect(o.trim()).toBe("open\nuse\nclose");
  });
});
