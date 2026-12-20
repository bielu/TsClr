import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Only lowered: the other path runs a whole generator at once.
// next() runs the rest of the generator inside the caller's call, and what a call knows about itself is kept once per thread
const source = `
const log = (...a: any[]) => console.log(a.map((x) => JSON.stringify(x) ?? "undefined").join(" "));
// A generator goes on inside the call of next(): the caller's variables, receiver, arguments and new.target must be its own again afterwards
function* counter(step: number) { let n = 0; const add = () => (n += step); while (true) { const got: any = yield add(); if (got) n = got; } }
function outer(this: any, start: number, ...rest: number[]) { let mine = start; const bump = () => ++mine; const g = counter(10); const seen: any[] = [g.next().value, bump(), g.next().value, bump(), g.next(100).value, mine, arguments.length, rest, this?.id];
  const inner = (k: number) => [k, mine, arguments[0], this?.id, g.next().value, mine, arguments[1]]; seen.push(inner(1), bump(), inner(2)); return seen; }
log(outer.call({ id: "me" }, 1, 2, 3));
class Made { target: any; after: any; values: number[]; constructor(gen: Iterator<any>) { this.target = new.target.name; const f = () => new.target?.name; gen.next(); this.after = [new.target.name, f()]; this.values = [gen.next().value]; gen.return?.(); this.after.push(new.target === Made, f()); } } class Sub extends Made { more = this.after.length; constructor(g: any) { super(g); log(new.target.name); } }
function* makes(): any { let i = 0; while (i < 5) { const t = function (this: any) { return new.target === undefined; }; yield i++; yield [t(), new (class Inner { name = new.target?.name ?? "field"; ok = true; })().ok]; } } log(new Made(makes()), new Sub(makes()));
// Inside the body, what a call sets is right again after each yield, whoever called next()
function* body(this: any, a: number, b = () => a): any { const c = { v: 1 }; const read = () => [a, b(), c.v, this?.tag, arguments.length]; yield read(); a++; c.v++; yield read(); try { yield [1].map(() => read())[0]; } finally { yield read(); } }
const it = body.call({ tag: "t" }, 5), callers = [() => it.next(), function () { let x = 1; const y = () => x++; y(); return [it.next().value, x, y()]; }, () => [0].map(() => it.next().value), () => it.return("end"), () => it.next()]; for (const c of callers) log(c());
// Two that run in turns, one that drives another, and one that fails in the middle of its caller
function* twice(g: Iterator<number>): any { let sum = 0; const add = (n: number) => (sum += n); for (let i = 0; i < 3; i++) { add(g.next().value as number); yield [i, sum]; } } const p = counter(1), q = counter(5); log([...twice(p)], [...twice(q)], p.next(), q.next(), [...twice(p as any)].length);
function* fails(): any { yield 1; throw new Error("inside"); } function drives(x: number) { let y = x; const up = () => ++y; const g = fails(); g.next(); try { g.next(); } catch (e: any) { up(); return [e.message, y, up(), arguments.length, g.next()]; } } log(drives(1));
function* nest(d: number): any { if (d > 0) { const here = () => d; yield here(); yield* nest(d - 1); yield here(); } } log([...nest(4)]); function deep(n: number): number { const g = counter(n); g.next(); return n ? deep(n - 1) + (g.next().value as number) : 0; } log(deep(50));
let runs = 0; function* endless(): any { yield 1; runs++; yield* endless(); } const e = endless(); for (let i = 0; i < 20; i++) e.next(); log(runs);
// An await in the middle of calls, with the conditions and receivers of the function around it
const later = <T>(v: T): Promise<T> => new Promise((r) => setTimeout(() => r(v), 1));
class Api { base = 1; async get(n: number) { await later(0); return this.base + n; } async sum(ns: number[]) { let t = 0; for (const n of ns) { if (!(await this.get(n)) || (n > 2 && (await later(n)) !== 3)) continue; t += (await this.get(await later(n))) * (await this.get(1)); } return [t, this.base, arguments.length]; } }
async function* ticks(n: number): any { const api = new Api(); for (let i = 0; i < n; i++) { const f = () => api.get(i); yield (await f()) === i + 1 && i !== 1 ? f() : [await f(), i]; } }
(async () => { const api = new Api(); log(await api.sum([1, 2, 3, 4])); const out: any[] = []; for await (const t of ticks(4)) out.push(t); log(out); const [x, y] = await Promise.all([api.sum([1]), api.sum([2, 3])]); log(x, y, { a: await api.get(1), ["b" + (await later(2))]: await api.get(2), c: api.base }); const r: any = {}; r.v = r.w = await later(7); r.v += await later(1); log(r, (await later(null)) ?? (await later("d")), typeof (await later(1)), \`\${await later("t")}-\${api.base}\`); (await later(1)) && (await later(0)) || log("end", (await later([1, 2])).map((n) => n * 2)); })();
`;
// What Node prints
const expected = `
[10,2,20,3,110,3,3,[2,3],"me",[1,3,1,"me",120,3,2],4,[2,4,1,"me",130,4,2]]
"Sub"
{"target":"Made","after":["Made","Made",true,"Made"],"values":[[true,true]]} {"target":"Sub","after":["Sub","Sub",false,"Sub"],"values":[[true,true]],"more":4}
{"value":[5,5,1,"t",1],"done":false}
[[6,6,2,"t",1],2,2]
[[6,6,2,"t",1]]
{"value":[6,6,2,"t",1],"done":false}
{"value":"end","done":true}
[[0,1],[1,3],[2,6]] [[0,5],[1,15],[2,30]] {"value":4,"done":false} {"value":20,"done":false} 3
["inside",2,3,1,{"done":true}]
[4,3,2,1,1,2,3,4]
2550
19
[18,1,1]
[1,[2,1],3,4]
[4,1,1] [14,1,1] {"a":2,"b2":3,"c":1}
{"w":7,"v":8} "d" "number" "t-1"
"end" [2,4]
`.trim();

describe("a function that a generator or an await goes on in", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`keeps its own variables, receiver, arguments and new.target${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
