import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
function run() {
  // an accessor replaced by its value, as a lazy property does on first read
  const proto = {};
  Object.defineProperty(proto, "k", { configurable: true, get() {
    Object.defineProperty(this, "k", { configurable: true, get() { return undefined; } });
    const value = "computed";
    Object.defineProperty(this, "k", { configurable: true, writable: true, value });
    return value;
  } });
  const o = Object.create(proto);
  const first = o.k, second = o.k;

  const p = {};
  Object.defineProperty(p, "x", { configurable: true, enumerable: true, get() { return 1; } });
  Object.defineProperty(p, "x", { value: 2 });
  const d = Object.getOwnPropertyDescriptor(p, "x") as any;
  console.log(first, second, typeof second, p.x, d.value, d.writable, d.enumerable, d.configurable, "get" in d);
}
run();`;

describe("Object.defineProperty on an accessor", () => {
  it("turns it into a data property when given a value, keeping the attributes not given", async () => {
    expect((await compileAndRun(source)).trim()).toBe("computed computed string 2 2 false true true false");
  }, 120000);
  it("does the same through the product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe("computed computed string 2 2 false true true false");
  }, 120000);
});
