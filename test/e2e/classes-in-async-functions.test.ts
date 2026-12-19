import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// regenerator hoists variables over its steps, but not class declarations
const source = `
class B<T = string> { v?: T; constructor(x?: any) { this.v = x ?? "d"; } list(): any {} }
async function t() { class F1 extends B { async get() { throw new Error("g"); } async *list() { yield* []; } } class F2 extends B<number> { async *list() { yield 1; } getNext(_c: any) { throw new Error("n"); } }
  const a = new F1(); const b = new F2(); const l = []; for await (const x of b.list()) l.push(x); for await (const x of a.list()) l.push(x); const run = (o: any) => new F2(o.x).v; console.log(a.v, l.join(), run({ x: 4 })); try { await a.get(); } catch (e: any) { console.log(e.message); } }
t().catch((e) => console.log("ERR", e.message));
(async () => { class S1 { static count = 2; static #p = 3; static p() { return S1.#p; } me() { return S1; } } await 1; class S2 extends S1 { get x() { return super.me().count; } } await 1; console.log(S1.name, S2.name, S1.p(), new S2().x, new S1().me() === S1); for (const k of [1, 2]) { class L { k = k; } await 1; console.log(new L().k, L.name); } })();
`;
const expected = `
S1 S2 3 2 true
1 L
2 L
d 1 4
g
`.trim();

describe("a class in an async function", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`is there after an await${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
