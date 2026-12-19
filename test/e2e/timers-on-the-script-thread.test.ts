import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// AbortSignal.timeout ran its listeners on a thread-pool thread, at the same time as the script
const source = `
const order: string[] = []; for (let i = 0; i < 12; i++) setTimeout(() => order.push(String(i)), 5);
AbortSignal.timeout(100000);
const s = AbortSignal.timeout(20), both = AbortSignal.any([s, new AbortController().signal]), log: string[] = [];
both.addEventListener("abort", () => { log.push("inner"); Promise.resolve().then(() => log.push("inner then")); });
s.addEventListener("abort", () => { log.push("outer"); Promise.resolve().then(() => log.push("outer then")); });
setTimeout(() => { console.log(order.join()); console.log(log.join()); }, 150);
`;
const expected = `
0,1,2,3,4,5,6,7,8,9,10,11
outer,inner,outer then,inner then
`.trim();

describe("timers due at the same time", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`fire in order, and a timeout signal's listeners run one after the other${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
