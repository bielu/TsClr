import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// A function with only number parameters gets a second method that takes them unboxed, which cannot be suspended. The types
// of TypeScript are gone once Babel has been there, those in comments are not: langsmith did not compile ("Unknown local: $retval").
// The second method of an ordinary function also took over the state of the async function before it.
const source = `
/** @param {number} ms @param {number} n */
async function wait(ms, n) { try { await null; return ms + n; } finally { await 1; } }
/** @param {number} a */
async function plain(a) { return a + 1; }
/** @param {number} from @param {number} to */
function* count(from, to) { for (let i = from; i < to; i++) yield i; }
/** @param {number} n */
function after(n) { if (n > 1) return "more"; try { return String(n); } finally { order.push(n); } }
const order = [];
console.log(after(2), after(1), order.join());
wait(1, 2).then((v) => { console.log(v, [...count(1, 4)].join()); return plain(4); }).then((v) => console.log(v));
`;

describe("async and generator functions with number parameters", () => {
  it("are suspended like any other", async () => {
    expect((await compileAndRun(source, "main.js", {}, { lowerAsync: true })).trim()).toBe("more 1 1\n3 1,2,3\n5");
  }, 120000);
});
