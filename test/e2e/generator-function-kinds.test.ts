import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Their prototype was Function.prototype, so the usual test for a generator (instanceof the constructor of one) was true for every
// function: LangGraph refused every task and entrypoint with 'Generators are disallowed'.
const source = `
const ig = (v: any) => v instanceof (Object.getPrototypeOf(function* () {}) as any).constructor;
const iag = (v: any) => v instanceof (Object.getPrototypeOf(async function* () {}) as any).constructor;
const o = { *m() {}, async *am() {}, n() {} };
class K { *m() {} static async *s() {} }
console.log(ig(function* () {}), ig(() => 1), ig(function () {}), ig(async () => 1), ig(async function* () {}), ig(o.n), ig(K));
console.log(iag(async function* () {}), iag(() => 1), iag(function* () {}), iag(async function () {}));
console.log((function* () {}).constructor.name, (async function* () {}).constructor.name, (() => 1).constructor.name);
console.log((function* () {}) instanceof Function, Object.prototype.toString.call(function* () {}));
`;
const expected = `
true false false false false false false
true false false false
GeneratorFunction AsyncGeneratorFunction Function
true [object GeneratorFunction]
`.trim();

describe("generator and async generator functions", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`have a prototype and constructor of their own${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
