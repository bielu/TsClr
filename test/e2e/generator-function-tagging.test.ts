import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Declarations are tagged before anything in the function runs
const source = `
const gen = (f: any) => f instanceof (Object.getPrototypeOf(function* () {}) as any).constructor;
console.log(gen(function* () {}), typeof gen); function* g() { yield 1; } console.log(g.name, gen(g), g.prototype !== undefined, Object.getPrototypeOf(g) === Object.getPrototypeOf(function* () {}), [...g()].join()); const nm = function* () { yield 2; }; console.log(nm.name, nm.constructor.name, JSON.stringify((function* () {}).name), [...nm()].join());
function out() { const early = inner.constructor.name; function* inner() { yield 3; } return early + [...inner()]; } console.log(out());
`;
const expected = `
true function
g true true true 1
nm GeneratorFunction "" 2
GeneratorFunction3
`.trim();

describe("generator functions", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`have the generator function prototype wherever they are written${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
