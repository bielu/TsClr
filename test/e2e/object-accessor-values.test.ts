import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
function run() {
  const o: any = {};
  Object.defineProperty(o, "a", { get: () => 1, set(_v: number) { }, enumerable: true, configurable: true });
  Object.defineProperty(o, "b", { value: 2, enumerable: true });
  Object.defineProperty(o, "hidden", { get: () => 5, enumerable: false });
  class P { get g() { return 9; } own = 3; }
  const out = [
    JSON.stringify(Object.entries(o)),
    JSON.stringify(Object.values(o)),
    JSON.stringify(Object.assign({}, o)),
    JSON.stringify(Object.fromEntries(Object.entries(o))),
    JSON.stringify(Object.entries(new P())),
    JSON.stringify({ ...o }),
  ];
  console.log(out.join("|"));
}
run();`;
const expected = [
  '[["a",1],["b",2]]', "[1,2]", '{"a":1,"b":2}', '{"a":1,"b":2}', '[["own",3]]', '{"a":1,"b":2}',
].join("|");

describe("Object.entries, values and assign call accessors", () => {
  it("native", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
