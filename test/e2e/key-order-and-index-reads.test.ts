import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The value came before the name; reading past the end of a number array gave NaN
const source = `
const order: string[] = [];
const O = (s: any) => { order.push(String(s)); return s; };
const made: any = { [O("a")]: O("b"), [O("c")]: O("d"), e: O("e"), [O("g")]() { return 1; } };
console.log(order.join(), Object.keys(made).join());
const one = [1]; const past = one[1]; console.log(past === undefined, past ?? "none");
function inFunction() { const two = [1]; const next = two[1]; return [next === undefined, (two[0] ?? 0) + 1].join(); }
console.log(inFunction());
function promise() { const p: any = later(); return typeof p; } async function later() { return 5; } console.log(promise());
`;
const expected = `
a,b,c,d,e,g a,c,e,g
true none
true,2
object
`.trim();

describe("computed keys and index reads", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`are evaluated in order, and give undefined past the end${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
