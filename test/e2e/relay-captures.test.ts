import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("a variable used two functions down", () => {
  it("reaches it whatever expression or statement the inner function sits in", async () => {
    const out = await compileAndRun(`
      class Box { constructor(public f: () => string) {} }
      function outer(v: string) {
        return function () {
          return [
            (() => v).call(null),
            new Box(() => v).f(),
            \`\${(() => v)()}\`,
            typeof (() => v),
            !(() => v) + "",
          ];
        };
      }
      function statements(v: string) {
        return function () {
          if ((() => v)() === v) console.log("condition");
          try { (() => console.log("try", v))(); }
          finally { (() => console.log("finally", v))(); }
          for (const x of [1].map(() => v)) console.log("of", x);
          try { throw (() => v)(); } catch (e) { console.log("throw", e); }
        };
      }
      console.log(outer("v")().join(" "));
      statements("s")();
    `);
    expect(out.trim()).toBe("v v v function false\ncondition\ntry s\nfinally s\nof s\nthrow s");
  }, 120000);
});
