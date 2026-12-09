import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("for (target in object) with a variable that is declared elsewhere", () => {
  it("assigns each key to the variable, and leaves the last key in it", async () => {
    const o = await compileAndRun(`
      const grouped: Record<string, number[]> = { a: [1], b: [2, 3] };
      const flattened: Record<string, any> = {};
      let node: string;
      for (node in grouped) if (grouped[node].length === 1) flattened[node] = grouped[node][0]; else flattened[node] = grouped[node];
      console.log(JSON.stringify(flattened), node);`);
    expect(o.trim()).toEqual('{"a":1,"b":[2,3]} b');
  }, 120000);

  it("assigns to a property, and to a variable a closure reads", async () => {
    const o = await compileAndRun(`
      const target: { key?: string } = {};
      const seen: string[] = [];
      for (target.key in { x: 1, y: 2 }) seen.push(target.key!);
      let k: string | undefined;
      const read = () => k;
      const keys: Array<string | undefined> = [];
      for (k in { p: 1, q: 2 }) keys.push(read());
      console.log(seen.join(","), keys.join(","));`);
    expect(o.trim()).toEqual("x,y p,q");
  }, 120000);
});
