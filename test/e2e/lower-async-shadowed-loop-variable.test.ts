import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const lowered = { lowerAsync: true };

describe("lowerAsync: a loop variable with the name of a parameter", () => {
  it("is a new variable in an async generator (LangChain's atee)", async () => {
    const o = await compileAndRun(`
      function atee(iter: AsyncGenerator<number>, length = 2): AsyncGenerator<number>[] {
        const buffers = Array.from({ length }, () => [] as any[]);
        return buffers.map(async function* makeIter(buffer) {
          while (true) {
            if (buffer.length === 0) {
              const result = await iter.next();
              for (const buffer of buffers) {
                buffer.push(result);
              }
            } else if (buffer[0].done) {
              return;
            } else {
              yield buffer.shift()!.value;
            }
          }
        });
      }
      async function* src() { yield 1; yield 2; }
      (async () => {
        const [a, b] = atee(src(), 2);
        const o: number[] = [], p: number[] = [];
        for await (const x of a) o.push(x);
        for await (const x of b) p.push(x);
        console.log(JSON.stringify([o, p]));
      })();`, "test.ts", {}, lowered);
    expect(o.trim()).toEqual("[[1,2],[1,2]]");
  }, 120000);

  it("is a new variable in an async function, and in a nested block", async () => {
    const o = await compileAndRun(`
      async function fill(n: number[], all: number[][]) {
        await Promise.resolve();
        for (const n of all) n.push(7);
        { const n = [9]; n.push(1); }
        return n.length;
      }
      (async () => {
        const a: number[] = [], b: number[] = [];
        console.log(await fill(a, [a, b]), a.length, b.length);
      })();`, "test.ts", {}, lowered);
    expect(o.trim()).toEqual("1 1 1");
  }, 120000);
});
