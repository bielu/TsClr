import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("++ and -- on an element access", () => {
  it("increments and decrements the element, and yields the old or the new value", async () => {
    const o = await compileAndRun(`
      const counts = { a: 1, b: 10 };
      const arr = [5, 6];
      const key = "a";
      console.log(counts[key]++, counts[key]);
      console.log(++counts[key], counts[key]);
      console.log(counts["b"]--, counts["b"]);
      console.log(--counts["b"], counts["b"]);
      console.log(arr[0]++, arr[0], ++arr[1], arr[1]);`);
    expect(o.trim().split("\n")).toEqual(["1 2", "3 3", "10 9", "8 8", "5 6 7 7"]);
  }, 120000);

  it("evaluates the object and the key once", async () => {
    const o = await compileAndRun(`
      const counts = { x: 0 };
      let calls = 0;
      const get = () => { calls++; return counts; };
      const name = () => { calls++; return "x"; };
      get()[name()]++;
      console.log(counts.x, calls);`);
    expect(o.trim()).toEqual("1 2");
  }, 120000);

  it("works on an object captured by an arrow function, in a statement", async () => {
    const o = await compileAndRun(`
      function run() {
        const counts = { PASS: 0, FAIL: 0 };
        const line = (kind) => { counts[kind]++; };
        line("PASS"); line("PASS"); line("FAIL");
        console.log(counts.PASS, counts.FAIL);
      }
      run();`);
    expect(o.trim()).toEqual("2 1");
  }, 120000);

  it("turns a missing property into NaN, as JavaScript does", async () => {
    const o = await compileAndRun(`
      const m = {};
      m["z"]++;
      console.log(m["z"]);`);
    expect(o.trim()).toEqual("NaN");
  }, 120000);
});
