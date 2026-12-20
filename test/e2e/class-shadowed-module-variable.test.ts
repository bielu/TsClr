import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Its methods read the module variable
const source = `
function u() { const w = () => "local"; class K { call() { return w(); } } const o = { m() { return w(); } }; console.log(w(), new K().call(), o.m(), (() => w())()); const E = class { call() { return w(); } }; console.log(new E().call()); }
u();
const w = () => "module";
console.log(w());
function u3() { const w = () => "local"; class K { v = w(); static s = w(); get g() { return w(); } constructor() { console.log(w()); } } const k = new K(); console.log(k.v, K.s, k.g); }
u3();
`;
const expected = `
local local local local
local
module
local
local local local
`.trim();

describe("a class in a function", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`reads a local that is named like a module variable${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
