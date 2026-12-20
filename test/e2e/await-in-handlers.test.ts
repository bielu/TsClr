import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// .NET cannot suspend a method inside a catch or finally block, so the compiler moves the code out of it (lower-async.ts)
const source = `
const log = (...a: any[]) => console.log(...a);
const tick = async (v: any) => { await null; return v; };
const fail = async (m: string) => { await null; throw new Error(m); };
async function inCatch() { try { await fail("one"); } catch (e: any) { const m = await tick(e.message); return "caught " + m; } return "never"; }
async function pattern() { try { await fail("two"); } catch ({ message }: any) { await null; return message; } }
async function rethrow() { try { await fail("three"); } catch (e) { await null; throw e; } }
async function inFinally(how: string) { const out: string[] = []; outer: for (let i = 0; i < 3; i++) { for (const j of [1, 2]) { try { if (how === "return" && i === 1) return out.join() + " returned"; if (how === "break" && i === 1) break outer; if (how === "continue" && j === 1) continue outer; if (how === "inner" && j === 1) continue; if (how === "throw" && i === 1) throw new Error("thrown"); out.push(i + "." + j); } finally { await tick(0); out.push("f"); } } } return out.join(); }
async function override() { try { return "try"; } finally { await null; return "finally"; } }
async function three(bad: boolean) { const out: string[] = []; try { if (bad) await fail("x"); out.push("ok"); } catch { await null; out.push("catch"); } finally { await null; out.push("finally"); } return out.join(); }
async function catchThrows() { try { try { await fail("a"); } catch { await fail("b"); } finally { await tick(0); log("inner finally"); } } catch (e: any) { return e.message; } }
async function nested() { try { await fail("outer"); } catch (e: any) { try { await fail("inner"); } catch (f: any) { await null; return e.message + " " + f.message; } } }
async function closures() { const fs: any[] = []; for (const x of [1, 2, 3]) { try { if (x === 2) await fail("c" + x); fs.push(() => x); } catch (e: any) { await null; fs.push(() => e.message + x); } } return fs.map(f => f()).join(); }
async function self(this: any, ...args: any[]) { try { await fail("t"); } catch { await null; return [this.name, arguments.length, args[1]].join(); } }
class Base { async m(x: any) { return "base " + x; } }
class Sub extends Base { async m(x: any) { try { await fail("s"); } catch { return await super.m(x); } finally { await null; } } }
const source = (n: number, name: string) => ({ [Symbol.asyncIterator]() { let i = 0; return { next: async () => { await null; return i < n ? { value: i++, done: false } : { value: undefined, done: true }; }, return: async () => { log("closed", name); return { value: undefined, done: true }; } }; } });
async function each(how: string) { const out: any[] = []; const fs: any[] = []; for await (const v of source(4, how) as any) { if (how === "break" && v === 2) break; if (how === "continue" && v === 1) continue; if (how === "return" && v === 1) return "returned " + v; if (how === "throw" && v === 1) throw new Error("body"); out.push(v); fs.push(() => v); } return out.join() + "|" + fs.map(f => f()).join(); }
async function syncSource() { let s = 0; for await (const v of [1, Promise.resolve(2), 3] as any) s += v; return s; }
async function destructured() { const out: any[] = []; for await (const [a, { b }] of [[1, { b: 2 }], [3, { b: 4 }]] as any) out.push(a + b); let z: any; for await (z of [7, 8] as any); return out.join() + z; }
async function labelled() { const out: any[] = []; a: for await (const v of source(3, "labelled") as any) { for (const w of [1, 2]) { if (w === 2) continue a; if (v === 2) break a; out.push(v + ":" + w); } } return out.join(); }
async function main() {
  const order: string[] = []; let q = Promise.resolve(); for (let i = 0; i < 12; i++) q = q.then(() => { order.push("t" + i); });
  inCatch().then(() => order.push("catch")); inFinally("return").then(() => order.push("finally")); three(true).then(() => order.push("three")); syncSource().then(() => order.push("for await")); await q; await tick(0); log(order.join(" "));
  log(await inCatch(), await pattern()); await rethrow().catch(e => log("re", e.message));
  for (const h of ["plain", "return", "break", "continue", "inner", "throw"]) await inFinally(h).then(v => log(h, v), e => log(h, "failed", e.message));
  log(await override(), await three(true), await three(false), await catchThrows(), await nested(), await closures());
  log(await self.call({ name: "me" }, 1, 2), await new Sub().m(5));
  for (const h of ["plain", "break", "continue", "return", "throw"]) await each(h).then(v => log(h, v), e => log(h, "failed", e.message));
  log(await syncSource(), await destructured(), await labelled());
}
main();
`;
const expected = `
t0 t1 t2 t3 t4 catch three t5 t6 finally t7 t8 for await t9 t10 t11
caught one two
re three
plain 0.1,f,0.2,f,1.1,f,1.2,f,2.1,f,2.2,f
return 0.1,f,0.2,f returned
break 0.1,f,0.2,f,f
continue f,f,f
inner f,0.2,f,f,1.2,f,f,2.2,f
throw failed thrown
inner finally
finally catch,finally ok,finally b outer inner 1,c22,3
me,2,2 base 5
plain 0,1,2,3|0,1,2,3
closed break
break 0,1|0,1
continue 0,2,3|0,2,3
closed return
return returned 1
closed throw
throw failed body
closed labelled
6 3,78 0:1,1:1
`.trim();

describe("await in catch, finally and for await", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`behaves as in Node${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
