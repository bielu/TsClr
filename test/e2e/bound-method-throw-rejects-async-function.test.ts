import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// A method of a runtime class (AbortSignal.throwIfAborted) was called through reflection, which wraps what it throws in a
// TargetInvocationException: an async function that called it did not reject but crashed the microtask, and a consumer
// awaiting its promise hung. The default abort reason was also a bare string, with no name.
const source = `
class It {
  signal: AbortSignal;
  constructor(signal: AbortSignal) { this.signal = signal; }
  async next() {
    this.signal.throwIfAborted();
    return { value: 1, done: false };
  }
}
async function main() {
  const ac = new AbortController();
  const it = new It(ac.signal);
  const first = await it.next();
  ac.abort();
  let rejected = "none";
  try { await it.next(); } catch (e: any) { rejected = e.name + ":" + (e instanceof Error); }
  let timeout = "none";
  try { AbortSignal.abort().throwIfAborted(); } catch (e: any) { timeout = e.name; }
  console.log([first.value, rejected, timeout, AbortSignal.abort("why").reason].join("|"));
}
main();`;
const expected = "1|AbortError:true|AbortError|why";

describe("a method of a runtime class that throws, called from an async function", () => {
  it("native", async () => {
    expect((await compileAndRun(source, "main.ts")).trim()).toBe(expected);
  }, 120000);
  it("product path", async () => {
    expect((await compileAndRun(source, "main.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
