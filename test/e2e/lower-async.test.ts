import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const lines = async (source: string) =>
  (await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim().split("\n");

describe("lowerAsync option", () => {
  it("returns to the caller at the first await", async () => {
    expect(await lines(`
      async function f() { console.log("a"); await null; console.log("c"); }
      f();
      console.log("b");
    `)).toEqual(["a", "b", "c"]);
  }, 120000);

  it("runs async generators and their finally blocks on break", async () => {
    expect(await lines(`
      async function* gen() {
        try { yield 1; await null; yield 2; yield 3; } finally { console.log("closed"); }
      }
      async function main() {
        for await (const v of gen()) { console.log(v); if (v === 2) break; }
        console.log("done");
      }
      main();
    `)).toEqual(["1", "2", "closed", "done"]);
  }, 120000);

  it("runs many calls concurrently", async () => {
    expect(await lines(`
      let started = 0;
      async function job(i: number) {
        started++;
        await new Promise(r => setTimeout(r, 20));
        return started === 200 ? i : -100000;
      }
      async function main() {
        const all: Promise<number>[] = [];
        for (let i = 0; i < 200; i++) all.push(job(i));
        const results = await Promise.all(all);
        console.log(results.reduce((a, b) => a + b, 0));
      }
      main();
    `)).toEqual(["19900"]);
  }, 120000);
  it("suspends inside ?., ?? and ??=", async () => {
    expect(await lines(`
      async function value(v: any) { await null; return v; }
      async function main() {
        const box: any = { get(x: any) { return x; }, inner: { n: 1 } };
        const none: any = null;
        console.log((await value(box))?.inner.n);
        console.log(box?.get(await value(2)));
        console.log(none?.get(await value(3)) === undefined);
        console.log(box.inner?.["n"], await value(4));
        console.log((await value(null)) ?? (await value(5)));
        console.log((await value(0)) ?? 99);
        const target: any = { set: 6 };
        target.set ??= await value(-1);
        target.unset ??= await value(7);
        console.log(target.set, target.unset);
      }
      main();
    `)).toEqual(["1", "2", "true", "1 4", "5", "0", "6 7"]);
  }, 120000);
});
