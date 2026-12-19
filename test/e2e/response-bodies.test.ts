import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The body may be a ReadableStream; reading it twice is an error
const source = `
(async () => { const enc = new TextEncoder(); const mk = () => new ReadableStream({ start(c) { c.enqueue(enc.encode("x1\\n\\n")); c.enqueue(enc.encode("x2")); c.close(); } });
console.log(await new Response(mk()).text()); const r = new Response(mk(), { status: 201, headers: { a: "b" } }); console.log(r.status, r.headers.get("a"), r.ok, r.body instanceof ReadableStream); const rd = r.body!.getReader(); console.log((await rd.read()).value!.length);
console.log(await new Response("t", { headers: new Headers({ q: "1" }) }).text(), (await new Response('{"a":1}').json()).a, new Uint8Array(await new Response(new Uint8Array([1, 2])).arrayBuffer()).join());
const twice = new Response("once"); await twice.text(); await twice.text().catch((e) => console.log(e.name)); await new Response("{").json().catch((e) => console.log(e.name)); })();
`;
const expected = `
x1

x2
201 b true true
4
t 1 1,2
TypeError
SyntaxError
`.trim();

describe("Response", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`reads a stream, a typed array or a string, once${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
