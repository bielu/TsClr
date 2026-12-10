import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
function t(f: () => any) { try { return String(f()); } catch (e: any) { return e.name + ":" + e.message.split(String.fromCharCode(10))[0]; } }
function run() {
  const out: string[] = [];
  out.push(t(() => JSON.stringify({ toJSON() { return { a: 1 }; } })));
  out.push(t(() => JSON.stringify({ x: { toJSON(k: string) { return "k=" + k; } } })));
  out.push(t(() => JSON.stringify({ a: 1, b: 2 }, (k, v) => (k === "a" ? undefined : v))));
  out.push(t(() => JSON.stringify({ a: 1, b: 2, c: 3 }, ["c", "a"])));
  out.push(t(() => JSON.stringify({ a: [1, 2], b: {} , c: []}, null, 2)));
  out.push(t(() => JSON.stringify({ a: 1 }, null, "--")));
  out.push(t(() => JSON.stringify({ d: new Date(0) })));
  out.push(t(() => JSON.stringify(new String("x"))));
  out.push(t(() => JSON.stringify([new Number(3), new Boolean(false)])));
  out.push(t(() => JSON.stringify([undefined, () => 1, Symbol("s")])));
  out.push(t(() => JSON.stringify({ [Symbol("s")]: 1, a: 1 })));
  out.push(t(() => { const o: any = {}; o.o = o; return JSON.stringify(o); }));
  out.push(t(() => { const a: any = { name: "a" }; return JSON.stringify({ x: a, y: a }); }));
  out.push(t(() => JSON.stringify([1e21, 1e-7, -0, 0.1, NaN])));
  out.push(t(() => JSON.stringify(JSON.parse('{"a":1,"b":[2]}', (k, v) => (typeof v === "number" ? v + 1 : v)))));
  out.push(t(() => JSON.parse("{bad")).split(":")[0]);
  console.log(out.join("|"));
}
run();`;
const expected = [
  '{"a":1}',
  '{"x":"k=x"}',
  '{"b":2}',
  '{"c":3,"a":1}',
  '{\n  "a": [\n    1,\n    2\n  ],\n  "b": {},\n  "c": []\n}',
  '{\n--"a": 1\n}',
  '{"d":"1970-01-01T00:00:00.000Z"}',
  '"x"',
  "[3,false]",
  "[null,null,null]",
  '{"a":1}',
  "TypeError:Converting circular structure to JSON",
  '{"x":{"name":"a"},"y":{"name":"a"}}',
  "[1e+21,1e-7,0,0.1,null]",
  '{"a":2,"b":[3]}',
  "SyntaxError",
].join("|");

describe("JSON.stringify and JSON.parse follow the specification", () => {
  it("native", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
