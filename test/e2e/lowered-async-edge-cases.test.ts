import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Lowered async functions and generators are driven by Async/Regenerator.cs, not by Babel's helpers. This covers what those
// helpers did: promises and thenables, the order of ticks, errors, finally, yield* and closing a generator early.
const source = `
const log = { push(...s: any[]) { for (const x of s) console.log(String(x)); } };
class Lazy<T> extends Promise<T> {
  inner: () => T;
  constructor(run: any) { super(typeof run === "function" && run.length ? run : (r: any) => r(null)); this.inner = () => "from then" as any; }
  static make() { const l = new Lazy<string>((r: any) => r(null)); return l; }
  then(a: any, b: any): any { log.push("then called"); return Promise.resolve(this.inner()).then(a, b); }
}
class Plain<T> extends Promise<T> {}
async function tick(name: string, n: number) { for (let i = 0; i < n; i++) { await null; log.push(name + i); } }
async function boom(x: any) { return x.missing.deeper; }
async function defaults(a = (() => { throw new Error("in default"); })()) { return a; }
async function nested(a: any = tick("d", 1)) { await a; return "nested"; }
async function swallow() { try { await boom({}); } catch (e: any) { return e.constructor.name + " " + (e instanceof TypeError); } finally { log.push("finally"); } }
async function finallyWins() { for (const i of [1, 2, 3]) { try { if (i === 2) continue; await null; if (i === 3) return "returned " + i; } finally { log.push("f" + i); await null; } } return "end"; }
async function recursion(n: number): Promise<number> { return n === 0 ? 0 : 1 + await recursion(n - 1); }
async function overflow() { const f: any = () => f() + 1; try { JSON.parse("{bad"); } catch (e: any) { return e.name; } }
function* inner(): any { try { const a = yield 1; log.push("got " + a); yield 2; } finally { log.push("inner closed"); } return "inner result"; }
function* outer(): any { const r = yield* inner(); log.push(r); try { yield 3; } catch (e) { log.push("caught " + e); yield 4; } }
async function* agen() { try { yield 1; yield await Promise.resolve(2); yield* (async function* () { yield 3; return 4; })(); } finally { await null; log.push("agen closed"); } }
async function main() {
  log.push(String(await Lazy.make()));
  log.push(String(await Promise.resolve("plain")));
  log.push(String(await { then(r: any) { log.push("thenable"); r("value"); } }));
  await Promise.all([tick("a", 3), tick("b", 3), (async () => { await new Promise<void>(r => r()); log.push("plain order"); })(),
    (async () => { await { then(r: any) { r(); } }; log.push("thenable order"); })(), (async () => { return tick("r", 1); })().then(() => log.push("returned promise"))]);
  log.push(await swallow());
  try { await defaults(); } catch (e: any) { log.push(e.message); }
  log.push(await nested()); log.push(await finallyWins()); log.push(String(await recursion(300))); log.push(String(await overflow()));
  const g = outer(); log.push(JSON.stringify([g.next(), g.next("x"), g.next(), g.throw("t"), g.next(), g.next()]));
  const h = outer(); h.next(); log.push(JSON.stringify([h.return("r"), h.next()]));
  const k = outer(); log.push(JSON.stringify(k.return("early")));
  try { const m = outer(); m.throw(new Error("not started")); } catch (e: any) { log.push(e.message); }
  let self: any; function* re(): any { try { self.next(); } catch (e: any) { yield e.name; } } self = re(); log.push(self.next().value);
  for await (const x of agen()) { log.push("ag" + x); if (x === 3) break; }
  const p = Promise.reject(new Error("late")); try { await p; } catch (e: any) { log.push(e.message); }
  log.push(Object.prototype.toString.call(g), String(g[Symbol.iterator]() === g), String(g instanceof outer));
  log.push(typeof (tick as any).name + tick.name + tick.length);
}
main();
`;
const expected = `
then called
from then
plain
thenable
value
a0
b0
plain order
r0
a1
b1
thenable order
a2
b2
returned promise
finally
TypeError true
in default
d0
nested
f1
f2
f3
returned 3
300
SyntaxError
got x
inner closed
inner result
caught t
[{"value":1,"done":false},{"value":2,"done":false},{"value":3,"done":false},{"value":4,"done":false},{"done":true},{"done":true}]
inner closed
[{"value":"r","done":true},{"done":true}]
{"value":"early","done":true}
not started
TypeError
ag1
ag2
ag3
agen closed
late
[object Generator]
true
true
stringtick2
`.trim();

describe("lowered async functions and generators", () => {
  for (const options of [{ lowerAsync: true }]) {
    it(`behave as in Node${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
