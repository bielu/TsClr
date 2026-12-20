import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// LangChain drops its trace policy, under a symbol, this way
const source = `
const SYM = Symbol("s"), other = Symbol("o"), k = "b";
const o: any = { a: 1, b: 2, c: 3, 4: "four", [SYM]: "sym", [other]: "other" };
const show = (x: any) => console.log(JSON.stringify(x), Object.getOwnPropertySymbols(x).map(String).join());
{ const { [SYM]: x, ...rest } = o; console.log(x); show(rest); }
{ const { [k]: x, [4]: y, ...rest } = o; console.log(x, y); show(rest); }
function f({ [SYM]: x, a, ...rest }: any) { show(rest); } f(o);
let z: any, r: any; ({ [other]: z, ...r } = o); console.log(z); show(r);
for (const { [k]: x, ...q } of [o]) show(q);
const g = ({ [SYM]: x = 1, ...q }: any) => show(q); g(o);
let n = 0; const { [(n++, "a")]: one, ...left } = o; console.log(n); show(left);
{ const { "x-y": d, 4: four, ...rest } = { "x-y": 1, 4: 2, e: 3 } as any; console.log(d, four); show(rest); }
`;
const expected = `
sym
{"4":"four","a":1,"b":2,"c":3} Symbol(o)
2 four
{"a":1,"c":3} Symbol(s),Symbol(o)
{"4":"four","b":2,"c":3} Symbol(o)
other
{"4":"four","a":1,"b":2,"c":3} Symbol(s)
{"4":"four","a":1,"c":3} Symbol(s),Symbol(o)
{"4":"four","a":1,"b":2,"c":3} Symbol(o)
1
{"4":"four","b":2,"c":3} Symbol(s),Symbol(o)
1 2
{"e":3}
`.trim();

describe("an object rest", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`leaves out symbol and quoted keys${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
