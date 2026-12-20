import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The order of LangChain's stream events depends on it
const source = `
const order: string[] = [];
const ticks = (n: number) => { let q = Promise.resolve(); for (let i = 0; i < n; i++) q = q.then(() => { order.push("t" + i); }); return q; };
const O = (s: string) => order.push(s);
const P = Promise.resolve("p");
async function* simple() { yield 1; yield 2; }
async function* awaits() { await null; yield 1; await null; yield P; }
async function* fin() { try { yield 1; await null; } finally { await null; O("fin"); } }
async function* loop() { for (const x of [1, 2]) { const y = await ret(); yield x; } }
async function* dele() { yield* simple(); }
async function ret() { return P; }
async function retAwait() { return await P; }
async function tryRet() { try { return await P; } finally { O("f"); } }
async function tryRet2() { try { return P; } finally { O("f"); } }
async function tryRet3() { try { return P; } finally { await null; O("f"); } }
async function race() { return Promise.race([P, new Promise(() => { })]); }
async function viaFinally() { return Promise.resolve(1).finally(() => { }); }
const each = (g: any) => async () => { for await (const v of g()) O("v" + v); };
const nexts = (g: any) => async () => { const it = g(); const a = it.next(), b = it.next(), c = it.next(); a.then((r: any) => O("n1")); b.then((r: any) => O("n2")); c.then((r: any) => O("n3" + r.done)); };
const early = (g: any) => async () => { for await (const v of g()) { O("v" + v); break; } };
async function main() {
  for (const [n, f] of Object.entries({ simple: each(simple), awaits: each(awaits), fin: each(fin), loop: each(loop), dele: each(dele), n1: nexts(simple), n2: nexts(awaits), n3: nexts(fin), e1: early(simple), e2: early(fin), ret, retAwait, tryRet, tryRet2, tryRet3, race, viaFinally, thenable: async () => ({ then(r: any) { O("then"); r(1); } }), lit: async () => { for await (const v of [P, 2] as any) O("v" + v); } })) {
    f().then(() => O("=")); await ticks(16); console.log(n, order.splice(0).join(" ")); }
}
main();
`;
const expected = `
simple t0 v1 t1 t2 v2 t3 t4 = t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
awaits t0 t1 v1 t2 t3 t4 vp t5 t6 = t7 t8 t9 t10 t11 t12 t13 t14 t15
fin t0 v1 t1 t2 fin t3 t4 = t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
loop t0 t1 t2 t3 v1 t4 t5 t6 t7 t8 v2 t9 t10 = t11 t12 t13 t14 t15
dele t0 t1 v1 t2 t3 t4 v2 t5 t6 t7 = t8 t9 t10 t11 t12 t13 t14 t15
n1 = t0 n1 t1 n2 n3true t2 t3 t4 t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
n2 = t0 t1 n1 t2 t3 n2 n3true t4 t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
n3 = t0 n1 t1 fin t2 n2 n3true t3 t4 t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
e1 t0 v1 t1 t2 t3 = t4 t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
e2 t0 v1 t1 t2 fin t3 t4 = t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
ret t0 t1 = t2 t3 t4 t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
retAwait t0 = t1 t2 t3 t4 t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
tryRet f t0 = t1 t2 t3 t4 t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
tryRet2 f t0 t1 = t2 t3 t4 t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
tryRet3 f t0 t1 t2 = t3 t4 t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
race t0 t1 = t2 t3 t4 t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
viaFinally t0 t1 t2 t3 = t4 t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
thenable then t0 = t1 t2 t3 t4 t5 t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
lit t0 vp t1 t2 v2 t3 t4 t5 = t6 t7 t8 t9 t10 t11 t12 t13 t14 t15
`.trim();

describe("generators and returned promises", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`take as many ticks as in Node${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
