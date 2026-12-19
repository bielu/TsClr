import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// It did not exist. An error's cause is an own property too, also when it is null or 0.
const source = `
const e = new AggregateError([new Error("a"), 2], "many");
console.log(e.name, e.message, e.errors.length, e.errors[0].message, e instanceof Error, e instanceof AggregateError, Object.keys(e).length, String(e));
console.log(new AggregateError(new Set([1])).errors.join(), new AggregateError([], "m", { cause: 3 }).cause);
Promise.any([Promise.reject(1), Promise.reject(new Error("x"))]).catch((x) => console.log(x.name, x.errors.length, x instanceof AggregateError, x.message));
class Mine extends AggregateError { constructor() { super([1, 2], "mine"); this.name = "Mine"; } } const m = new Mine(); console.log(m.name, m.errors.length, m instanceof Mine, m instanceof AggregateError);
const c = new Error("m", { cause: 0 }); console.log(c.cause, Object.getOwnPropertyNames(c).includes("cause"), "cause" in new Error("z"), new Error("m", { cause: undefined }).hasOwnProperty("cause"));
`;
const expected = `
AggregateError many 2 a true true 0 AggregateError: many
1 3
Mine 2 true true
0 true false true
AggregateError 2 true All promises were rejected
`.trim();

describe("AggregateError", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`holds its errors, can be extended, and is what Promise.any rejects with${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
