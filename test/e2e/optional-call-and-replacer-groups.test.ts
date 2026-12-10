import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
function run() {
  const out: string[] = [];
  const x: any = { a: {}, f: { g(v: number) { return v * 2; } } };
  out.push(String(x.a?.b?.(1)));
  out.push(String(x.f?.g?.(4)));
  out.push(String(x.missing?.b?.(1)));
  out.push(String(x.a?.b?.(1) ?? "dflt"));
  out.push("foo_bar_baz".replace(/_+([a-z0-9])/g, (_m, c) => c.toUpperCase()));
  out.push("aXbX".replace(/(X)/g, (m, g1, off) => g1.toLowerCase() + off));
  out.push("ab".replace(/(x)?b/, (m, g1, off, whole) => typeof g1 + ":" + off + ":" + whole));
  out.push("k=v".replace(/([a-z])=([a-z])/, (...args) => String(args.length)));
  console.log(out.join("|"));
}
run();`;
const expected = "undefined|8|undefined|dflt|fooBarBaz|ax1bx3|aundefined:1:ab|5";

describe("optional call after an optional member, and replacer function arguments", () => {
  it("native", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
