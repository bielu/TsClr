import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// f()?.g() called f twice, and each further link doubled that
const source = `
const log: string[] = []; const L = (s: string) => { log.push(s); return s; }; class O { v = 7; n: any = null; fn(x: any) { L("fn" + x); return this; } get g() { L("g"); return this; } #p() { return this.v; } p(o?: O) { return o?.#p(); } none: any; arr = [(x: number) => x * 2]; } const mk = (): any => { L("mk"); return new O(); };
const t = (n: string, f: () => any) => { log.length = 0; let r; try { r = f(); } catch (e: any) { r = "ERR " + e.message; } console.log(n, r, log.join()); };
t("1", () => mk()?.g?.g.v); t("2", () => mk().none?.().a.b.c); t("3", () => mk()?.none?.(L("arg")).a.b); t("4", () => mk()?.fn?.(1).g?.["v"]); t("5", () => mk()?.[L("v")]); t("6", () => mk().n?.[L("no")]); t("7", () => mk()["fn"]?.(L("a")).v); t("8", () => mk()?.["fn"](2).v);
t("9", () => mk()?.arr[0](4)); t("10", () => mk().arr?.[0]?.(5)); t("11", () => new O().p(new O()) + "," + new O().p()); t("12", () => (mk()?.g).v); t("13", () => { const o: any = { a: { b: 1, c: 2 } }; return [delete o?.a?.b, delete o?.z?.b, JSON.stringify(o)].join(); });
t("14", () => { const u: any = undefined; return [u?.a.b.c(), u?.(L("x")), u?.[L("y")], typeof u?.q].join(); }); t("16", () => mk()?.fn(mk()?.fn(3)?.v)?.v);
t("17", () => { let i = 0; const a: any[] = [null, { k: 1 }]; return [a[i++]?.k, a[i++]?.k, i].join(); }); t("18", () => { const r = []; for (let i = 0; i < 3; i++) r.push((() => mk()?.fn(i)?.v)()); return r.join(); }); t("19", () => { const o: any = { x: { y: 5 } }; return o?.x!.y + (o.q?.y ?? 3); });
class P { m() { return { z: 9 }; } } class Q extends P { m(): any { return (super.m as any)?.().z; } k() { return (super.m()?.z) + ((super.zz as any)?.().y ?? "none"); } } t("20", () => new Q().m() + "," + (new Q() as any).k()); async function as() { const x = (await Promise.resolve(mk()))?.fn(await Promise.resolve(8))?.v; return x; } function* ge(): any { const x: any = (yield 1)?.g?.v; yield x; } const it = ge(); it.next(); console.log(it.next(mk()).value); as().then((v) => console.log(v, log.join()));
t("21", () => { let o: any = mk(); const r: any[] = []; (o?.arr as any).forEach((f: any) => r.push(o?.fn(f?.(1))?.v)); o = null; r.push(o?.arr); return r.join(); }); let f0 = 0; const q: any = { get a() { f0++; return { b: 1 }; } }; q.a.b += 1; q.a.b++; q.a.b ??= 2; q["a"]["b"] ||= 4; console.log("assign", f0); let f1 = 0; const w = () => { f1++; return { b: undefined as any, c: [1] }; }; w().b ??= 5; w().c[0] += 2; w().c[0]++; w().b?.x; console.log("w", f1);
`;
const expected = `
1 7 mk,g,g
2 undefined mk
3 undefined mk
4 7 mk,fn1,g
5 7 mk,v
6 undefined mk
7 7 mk,a,fna
8 7 mk,fn2
9 8 mk
10 10 mk
11 7,undefined 
12 7 mk,g
13 true,true,{"a":{"c":2}} 
14 ,,,undefined 
16 7 mk,mk,fn3,fn7
17 ,1,2 
18 7,7,7 mk,fn0,mk,fn1,mk,fn2
19 8 
20 9,9none 
7
21 7, mk,fn2
assign 4
w 4
7 mk,fn2,fn8
`.trim();

describe("optional chains", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`evaluate the object of each link once${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
