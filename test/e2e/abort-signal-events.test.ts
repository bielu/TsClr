import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// AbortSignal had its own listeners, without any of these
const source = `
const c1 = new AbortController(), c2 = new AbortController();
const any = AbortSignal.any([c1.signal, c2.signal]), tm = AbortSignal.timeout(30);
console.log(any instanceof AbortSignal, tm instanceof AbortSignal, c1.signal instanceof AbortSignal, any instanceof EventTarget, c1 instanceof AbortController);
const nested = AbortSignal.any([any, tm]); const log: string[] = [];
for (const [n, s] of [["c1", c1.signal], ["any", any], ["nested", nested], ["tm", tm]] as [string, AbortSignal][]) { s.addEventListener("abort", () => log.push(n + " once"), { once: true }); s.addEventListener("abort", (e) => log.push(n + " " + e.type + " " + (e.target === s))); s.onabort = () => log.push(n + " on"); }
const l = () => log.push("removed!"); nested.addEventListener("abort", l); nested.removeEventListener("abort", l);
c1.abort(); console.log(log.join("|")); console.log(any.aborted, nested.aborted, tm.aborted, (any.reason as any)?.name, (nested.reason as any)?.message);
const pre = AbortSignal.any([c1.signal]); console.log(pre.aborted, pre.reason === c1.signal.reason);
try { pre.throwIfAborted(); } catch (e: any) { console.log(e.name, e.message, e instanceof Error); }
const c3 = new AbortController(); const n2 = AbortSignal.any([AbortSignal.any([c3.signal]), AbortSignal.timeout(20)]);
n2.addEventListener("abort", () => console.log("n2", (n2.reason as any).name, (n2.reason as any).message));
setTimeout(() => console.log("tm", tm.aborted, (tm.reason as any)?.name, n2.aborted, c3.signal.aborted), 80);
`;
const expected = `
true true true true true
c1 once|c1 abort true|c1 on|any once|any abort true|any on|nested once|nested abort true|nested on
true true false AbortError This operation was aborted
true true
AbortError This operation was aborted true
n2 TimeoutError The operation was aborted due to timeout
tm true TimeoutError true false
`.trim();

describe("an abort signal", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`is an EventTarget, with onabort, once and the event's target${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
