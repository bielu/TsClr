import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("lowerAsync: a closure made in a loop keeps the variables of its own iteration", () => {
  it("in an async function with an await in the loop (LangChain's RunnableMap)", async () => {
    const o = await compileAndRun(`
      async function* count(v: number) { yield v; yield v + 10; }
      (async () => {
        const gens: Record<string, AsyncGenerator<number>> = { a: count(1), b: count(2) };
        const tasks = new Map(Object.entries(gens).map(([key, gen]) =>
          [key, gen.next().then((result) => ({ key, gen, result }))] as const));
        const seen: string[] = [];
        let rounds = 0;
        while (tasks.size && rounds++ < 20) {
          const { key, result, gen } = await Promise.race(tasks.values());
          tasks.delete(key);
          if (!result.done) {
            seen.push(key + result.value);
            tasks.set(key, gen.next().then((result) => ({ key, gen, result })));
          }
        }
        console.log(seen.sort().join(","), tasks.size);
      })();`, "test.ts", {}, { lowerAsync: true });
    expect(o.trim()).toEqual("a1,a11,b12,b2 0");
  }, 120000);

  it("in a for loop, a callback sees its own let", async () => {
    const o = await compileAndRun(`
      (async () => {
        const fns: Array<() => number> = [];
        for (let i = 0; i < 3; i++) { const j = i * 10; await Promise.resolve(); fns.push(() => i + j); }
        console.log(fns.map((f) => f()).join(","));
      })();`, "test.ts", {}, { lowerAsync: true });
    expect(o.trim()).toEqual("0,11,22");
  }, 120000);
});
