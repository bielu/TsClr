import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("import * as ns from a module of the same assembly", () => {
  it("gives an object holding the exports", async () => {
    const out = await compileAndRun(`
      import * as math from "./math";
      console.log(math.add(1, 2), math.PI, new math.Box(4).v, Object.keys(math).sort().join());
    `, "main.ts", {
      "math.ts": `
        export const PI = 3;
        export function add(a: number, b: number) { return a + b; }
        export class Box { v: number; constructor(v: number) { this.v = v; } }
      `,
    });
    expect(out.trim()).toBe("3 3 4 Box,PI,add");
  }, 120000);

  it("is one object, whose properties follow the exports", async () => {
    const out = await compileAndRun(`
      import * as counter from "./counter";
      import { again } from "./again";
      const same = counter;
      console.log(same === counter, again() === counter, counter.count, same.count);
      counter.add();
      const name = "count";
      console.log(counter.count, same.count, counter[name], JSON.stringify({ ...counter, add: 0, self: 0 }));
      console.log("count" in counter, "other" in counter, (counter as any).other, counter.self(1) === counter);
      try { (same as any).count = 5; console.log("assigned"); } catch (e: any) { console.log(e.name, counter.count); }
      function shadowed(counter: any) { return [counter.count, (() => counter.count)(), counter.add()].join(); }
      console.log(shadowed({ count: "own", add: () => "mine" }));
      { const counter = { count: "block" }; console.log(counter.count); }
      console.log([1, 2].map(counter.twice), counter.twice?.(4), typeof counter.add, new counter.Box(7).v);
    `, "main.ts", {
      "counter.ts": `
        export let count = 1;
        export function add() { count++; }
        export const self = function (_: number) { return this; };
        export const twice = (n: number) => n * 2;
        export class Box { constructor(public v: number) {} }
      `,
      "again.ts": `
        import * as counter from "./counter";
        export const again = () => counter;
      `,
    });
    expect(out.trim().split("\n").map(l => l.trim())).toEqual([
      "true true 1 1",
      '2 2 2 {"add":0,"count":2,"self":0}',
      "true false undefined true",
      "TypeError 2",
      "own,own,mine",
      "block",
      "[ 2, 4 ] 8 function 7",
    ]);
  }, 120000);
});
