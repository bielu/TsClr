import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The tag is a call around the function, which must not cost it the name it gets from a variable or a property.
const source = `
const f = async function* () { yield 1; }; let g: any; g = async function* () {}; const o = { h: async function* () {}, "x-y": async function* () {} };
export async function* decl(a: number, b: number) { yield a; }
console.log(f.name, g.name, o.h.name, o["x-y"].name, decl.name, decl.length, (async function* named() {}).name);
function outer() { const early = inner.constructor.name; async function* inner() { yield 2; } return early + inner.name; }
console.log(outer());
if (f) { async function* blk() { yield 3; } console.log(blk.name, blk.constructor.name); }
(async () => { for await (const v of decl(7, 8)) console.log(v); for await (const v of f()) console.log(v); })();
`;
const expected = `
f g h x-y decl 2 named
AsyncGeneratorFunctioninner
blk AsyncGeneratorFunction
7
1
`.trim();

describe("async generator functions after the async lowering", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`keep their names and are tagged before they run${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
