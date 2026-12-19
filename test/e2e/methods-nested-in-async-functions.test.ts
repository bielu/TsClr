import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// regenerator moved the variables of nested methods out to the async function, where concurrent and recursive calls shared them
const source = `
async function u() { const w = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  class K { v: any; constructor(v: any) { this.v = v; } async call() { await w(5); const f = () => this.v; return this.v + f(); } async plain() { await w(5); return this.v; } sync() { return () => this.v; } *gen() { yield 1; yield this.v; } async args(..._a: any[]) { await w(3); return arguments[0] + this.v; } async param(p: any) { await w(3); return p + this.v; } }
  const a = new K("a"), b = new K("b"); console.log((await Promise.all([a.call(), b.call()])).join()); console.log((await Promise.all([a.plain(), b.plain()])).join()); const fa = a.sync(), fb = b.sync(); console.log(fa(), fb());
  const ga = a.gen(), gb = b.gen(); ga.next(); gb.next(); console.log(ga.next().value, gb.next().value); console.log((await Promise.all([a.args(1), b.args(2)])).join(), (await Promise.all([a.param(1), b.param(2)])).join()); }
const first = u();
const w = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function u2(k: string) { await w(1); const o = { fact(n: number): number { const m = n; if (n < 2) return 1; const r: number = o.fact(n - 1); return r * m; }, async slow(x: any) { const y = x; let z = 0; for (let i = 0; i < 3; i++) { await w(1); z += i; } return k + y + z; }, get g() { const q = k + "g"; return q; }, *it(p: any) { const loc = p; yield loc; function inner() { const loc2 = loc + p; return loc2; } yield inner(); }, [\`c\${k}\`](v: any) { var t = v; return () => t; } };
  const c1 = (o as any)[\`c\${k}\`](1), c2 = (o as any)[\`c\${k}\`](2); await w(1); console.log(o.fact(5), (await Promise.all([o.slow("a"), o.slow("b")])).join(), o.g, [...o.it(1)].join(), c1(), c2()); const i1 = o.it(3), i2 = o.it(4); i1.next(); i2.next(); console.log(i1.next().value, i2.next().value); }
async function s() { class P { static #n = 0; #priv(a: number) { const b = a * 2; return () => b + P.#n; } run(a: number) { const f = this.#priv(a); return f; } set v(x: number) { const d = x; this.t = d; } t = 0; async *ag(x: number) { const y = x; await w(1); yield y; for await (const z of [y + 1]) yield z; } } await w(1); const p = new P(); const f1 = p.run(1), f2 = p.run(2); p.v = 9; console.log(f1(), f2(), p.t); const col = async (n: number) => { const l = []; for await (const x of p.ag(n)) l.push(x); return l.join(); }; console.log((await Promise.all([col(1), col(5)])).join("|")); }
first.then(() => u2("A")).then(() => Promise.all([u2("B"), s()]));
`;
const expected = `
aa,bb
a,b
a b
a b
1a,2b 1a,2b
120 Aa3,Ab3 Ag 1,2 1 2
6 8
2 4 9
1,2|5,6
120 Ba3,Bb3 Bg 1,2 1 2
6 8
`.trim();

describe("methods of classes and objects inside an async function", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`keep their variables and this to themselves${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
