import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The object of a method call is at two places in the tree. Every pass that visited both took twice as long per link,
// so a chain of 40 calls never finished compiling.
describe("long chains of method calls", () => {
  for (const [name, link] of [["a.b()", ".add(1)"], ["a?.b()", "?.add(1)"]]) {
    it(`${name} compiles in linear time`, async () => {
      const source = `
const counter: any = { n: 0, add(x: number) { this.n += x; return this; } };
const run = () => counter${link.repeat(40)}.n;
class Base { start() { return counter; } }
class Derived extends Base { run() { return super.start()${link.repeat(40)}.n; } }
console.log(run(), new Derived().run());`;
      expect((await compileAndRun(source)).trim()).toBe("40 80");
    }, 60000);
  }
});
