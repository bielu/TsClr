import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The order of microtasks around the end of an async function, for each way it can end
const source = `
const log: string[] = [];
async function plain(n: any) { await null; log.push("plain end"); return n; }
async function inTry(n: any) { try { await null; } catch (e) { } log.push("inTry end"); return n; }
async function caught(n: any) { try { await Promise.reject("x"); } catch (e) { } log.push("caught end"); return n; }
async function nothing() { try { await Promise.reject("x"); } catch (e) { } log.push("nothing end"); }
async function early() { try { await null; return "e"; } finally { log.push("early end"); } }
async function thrower() { await null; log.push("thrower end"); throw "t"; }
function ticks(name: string, n: number) { let q = Promise.resolve(); for (let i = 0; i < n; i++) q = q.then(() => { log.push("  tick " + i); }); return q; }
async function main() { }
let chain: Promise<any> = Promise.resolve();
for (const f of [plain, inTry, caught, nothing, early, thrower]) chain = chain.then(() => { const p = (f as any)("v"); p.then(() => log.push("done " + f.name), () => log.push("failed " + f.name)); return ticks("", 5); });
chain.then(() => console.log(log.join("\\n")));
`;
const expected = `
plain end
  tick 0
done plain
  tick 1
  tick 2
  tick 3
  tick 4
inTry end
  tick 0
done inTry
  tick 1
  tick 2
  tick 3
  tick 4
caught end
  tick 0
done caught
  tick 1
  tick 2
  tick 3
  tick 4
nothing end
  tick 0
done nothing
  tick 1
  tick 2
  tick 3
  tick 4
early end
  tick 0
done early
  tick 1
  tick 2
  tick 3
  tick 4
thrower end
  tick 0
failed thrower
  tick 1
  tick 2
  tick 3
  tick 4
`.trim();

describe("async functions", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`settle in the same tick as in Node${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
