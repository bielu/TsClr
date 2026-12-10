import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// How many microtask ticks an operation takes is observable: code that races a queue of callbacks
// (p-queue in LangChain's callbacks) behaves differently when a tick more or less passes. The counts are Node's.
// Only the lowered path (the product's) is checked: the native async path printed nothing for this program.
const source = `
async function ticks(fn: () => Promise<unknown>): Promise<number> {
  let done = false;
  fn().then(() => { done = true; });
  let n = 0;
  while (!done && n < 50) { await null; n++; }
  return n;
}
async function leaf() { return 1; }
async function awaits() { await leaf(); }
async function awaits2() { await leaf(); await leaf(); }
async function retPromise() { return leaf(); }
async function retPromiseAwait() { return await leaf(); }
async function awaitThenable() { await { then(r: (v: number) => void) { r(1); } }; }
async function awaitNonPromise() { await 5; }
async function allOf() { await Promise.all([leaf(), leaf()]); }
async function allMap() { await Promise.all([1, 2].map(async () => { await leaf(); })); }
async function thenChain() { await Promise.resolve().then(() => 1).then(() => 2); }
async function newPromise() { await new Promise((res) => res(1)); }
async function finally1() { await leaf().finally(() => {}); }
async function finallyChain() { await Promise.resolve(1).finally(() => {}).then(() => 2); }
async function newPromiseThenResolve() { await new Promise((res) => { leaf().then(res); }); }
async function run() {
  const cases: Record<string, () => Promise<unknown>> = { leaf, awaits, awaits2, retPromise, retPromiseAwait, awaitThenable, awaitNonPromise, allOf, allMap, thenChain, newPromise, newPromiseThenResolve, finally1, finallyChain };
  const out: string[] = [];
  for (const k of Object.keys(cases)) out.push(k + "=" + (await ticks(cases[k])));
  // finally passes the value or the reason on, whatever its callback returns
  const kept = await Promise.resolve(2).finally(() => 3);
  const reason = await Promise.reject("r").finally(() => 4).catch((e) => "caught " + e);
  const thrown = await Promise.resolve(1).finally(() => { throw "t"; }).catch((e) => "caught " + e);
  out.push("kept=" + kept, "reason=" + reason, "thrown=" + thrown);
  console.log(out.join(" "));
}
run();`;
const expected = "leaf=1 awaits=2 awaits2=3 retPromise=3 retPromiseAwait=2 awaitThenable=3 awaitNonPromise=2 allOf=3 allMap=4 thenChain=4 newPromise=2 newPromiseThenResolve=3 finally1=5 finallyChain=6 kept=2 reason=caught r thrown=caught t";

describe("microtask ticks match Node", () => {
  it("product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
