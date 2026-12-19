import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// AbortSignal.any was missing. LangChain's streamEvents falls back to a controller of its own then, whose reason is
// another object than the one it compares with, so stopping early while a signal was given threw the abort error.
const source = `
const a = new AbortController(), b = new AbortController();
const any: any = (AbortSignal as any).any([a.signal, b.signal]);
const log: any[] = [];
a.signal.addEventListener("abort", () => log.push("own"));
any.addEventListener("abort", () => log.push("any"));
log.push(any instanceof AbortSignal, any.aborted);
const reason = new Error("stop");
b.abort(reason);
a.abort();
log.push(any.aborted, any.reason === reason);
const already = (AbortSignal as any).any(new Set([AbortSignal.abort("x"), a.signal]));
log.push(already.aborted, already.reason);
const c = new AbortController();
const nested = (AbortSignal as any).any([(AbortSignal as any).any([c.signal])]);
c.abort();
log.push(nested.reason === c.signal.reason, nested.reason.name);
log.push((AbortSignal as any).any([]).aborted);
try { (AbortSignal as any).any([1]); } catch (e: any) { log.push(e instanceof TypeError); }
console.log(log.join(" "));
`;
const expected = "true false any own true true true x true AbortError false true";

describe("AbortSignal.any", () => {
  it("follows the first signal that aborts, with its reason", async () => {
    expect((await compileAndRun(source, "main.ts")).trim()).toBe(expected);
  }, 120000);
});
