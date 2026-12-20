import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// What the SDKs of OpenAI, Anthropic and the Model Context Protocol use and LangChain's own packages do not.
// The expected output is what Node prints.
describe("what provider SDKs use", () => {
  it("a function declaration with @type in its documentation comment keeps its body", async () => {
    const out = await compileAndRun(`
/** @typedef {(a: number) => number} Twice */
/** @type {Twice} */
function twice(a) { "use strict"; const b = a * 2; return b; }
const wrapped = (() => {
  /** @type {import("./none").Other} */
  function inner(a) { if (!a) return "none"; return early(a); function early(x) { return x + later; } }
  let later = "!";
  return inner;
})();
console.log(twice(4), wrapped(0), wrapped("a"));
`, "test.js");
    expect(out.trim()).toBe("8 none a!");
  });

  // TypeScript writes private fields in a class as a computed key: [(_a = new WeakMap(), ..., Symbol.iterator)]() { }
  for (const lowerAsync of [false, true]) {
    it("a computed key may be long and span lines" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const key = (last: string) => `(_a = new WeakMap(), _b = function _b(text) {
    // it's 'quoted' "both" ways
    return text + ${JSON.stringify("x".repeat(1200))}.length;
  }, ${last})`;
      const out = await compileAndRun(`
var _a, _b;
class A {
  constructor() { _a.set(this, 1); }
  [${key("Symbol.iterator")}]() { return [_a.get(this), _b("n")][Symbol.iterator](); }
  get [${key('"got"')}]() { return "getter"; }
  static [${key('"made"')}]() { return "static"; }
  static get [${key('"read"')}]() { return "static getter"; }
}
console.log([...new A()].join(), (new A() as any).got, (A as any).made(), (A as any).read);
const local = () => { class B { [${key('"m"')}]() { return "local"; } } return (new B() as any).m(); };
const object: any = { [${key('"o"')}]() { return "object"; } };
console.log(local(), object.o());
`, "test.ts", {}, { lowerAsync });
      expect(out.trim()).toBe("1,n1200 getter static static getter\nlocal object");
    });
  }

  it("a module can export the built-in modules it imports, and process is one", async () => {
    const out = await compileAndRun(`
import { fs, path, sep, process, nothing } from "./node";
import * as all from "./node";
import proc, { platform } from "node:process";
console.log(typeof fs.readFileSync, typeof fs.promises.readFile, path.join("a", "b") === "a" + sep + "b", nothing);
console.log(typeof all.fs.readFileSync, process === globalThis.process, proc === process, platform === process.platform);
`, "test.ts", { "node.ts": `
import * as fs from "node:fs";
import * as path from "node:path";
import { sep } from "node:path";
import process from "process";
const nothing = undefined;
export { fs, path, sep, process, nothing };
` });
    expect(out.trim()).toBe("function function true undefined\nfunction true true true");
  });

  it("names can be imported from a CommonJS module, and exported again", async () => {
    const out = await compileAndRun(`
import whole, { twice, later as renamed } from "./lib.js";
import * as all from "./lib.js";
import { twice as again, all as nested } from "./forward.js";
console.log(twice(2), again(3), whole.twice(4), all.twice(5), all.default === whole, nested.twice(6));
console.log(renamed, Object.keys(all).filter(name => name !== "module.exports").sort().join());
import("./lib.js").then(lib => console.log(lib.twice(7), lib.default.twice(8)));
`, "test.mjs", {
      "lib.js": `"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.twice = twice;
function twice(n) { return n * 2; }
exports.later = "set";
`,
      "forward.js": `export { twice } from "./lib.js"; import * as all from "./lib.js"; export { all };`,
    });
    expect(out.trim()).toBe("4 6 8 10 true 12\nset __esModule,default,later,twice\n14 16");
  });

  it("export const with a pattern exports each name", async () => {
    const out = await compileAndRun(`
import { a, c, first, third, rest } from "./names";
console.log(a, c, first, third, rest.d);
`, "test.ts", { "names.ts": `
export const { a, b: { c = 5 }, ...rest }: any = { a: 1, b: {}, d: 4 }, [first, , third] = [7, 8, 9];
` });
    expect(out.trim()).toBe("1 5 7 9 4");
  });

  it("a CommonJS module that only passes exports on, and has a variable named module", async () => {
    const out = await compileAndRun(`
import all from "./all.cjs";
console.log(Object.keys(all).join());
`, "test.ts", {
      "all.cjs": `
var modules = [{ a: 1 }, { b: 2 }];
for (var i = 0; i < modules.length; i++) {
  var module = modules[i];
  Object.assign(exports, module);
}
` });
    expect(out.trim()).toBe("a,b");
  });

  it("an ES module with a bundled CommonJS module in it exports what it says", async () => {
    const out = await compileAndRun(`
import { n as value } from "./bundle.mjs";
console.log(value);
`, "test.ts", {
      "bundle.mjs": `
const wrap = f => { const module = { exports: {} }; f(module.exports, module); return module.exports; };
const inner = wrap((exports, module) => { module.exports = { a: 1 }; });
const value = inner.a;
export { value as n };
` });
    expect(out.trim()).toBe("1");
  });

  it("a function with a type in its documentation comment keeps its body", async () => {
    const out = await compileAndRun(`
import { pick, arrow, Holder } from "./typed.mjs";
console.log(pick(1), arrow(2), new Holder().get(3));
`, "test.ts", {
      "typed.mjs": `
export const pick = typeof Object === "function" ? /** @type {import("x").Pick} */ function pick(value) { return value + 1; } : false;
export const arrow = /** @type {import("x").Pick} */ (value) => value + 1;
export class Holder {
  /** @type {import("x").Pick} */
  get(value) { return value + 1; }
}
` });
    expect(out.trim()).toBe("2 3 4");
  });

  it("the parts of a URL can be set", async () => {
    const out = await compileAndRun(`
const url = new URL("http://a:b@c.com:81/d?e=f#g");
url.username = "x y"; url.password = "z"; url.hash = ""; url.search = "?q=1"; url.pathname = "p p"; url.port = "443"; url.protocol = "https"; url.hostname = "h.org";
url.searchParams.set("r", "s t");
console.log(url.href, url.searchParams.get("q"), [...url.searchParams].length);
const params = new URLSearchParams([["a", "1"], ["b", "x y&"]]);
console.log(params.toString(), new URLSearchParams("a=b+c").get("a"), new URL("http://a.b/p%20q").href);
`);
    expect(out.trim().split("\n").map(l => l.trim())).toEqual(["https://x%20y:z@h.org/p%20p?q=1&r=s+t 1 2", "a=1&b=x+y%26 b c http://a.b/p%20q"]);
  });

  it("Function.prototype has the usual Symbol.hasInstance", async () => {
    const out = await compileAndRun(`
class A {}
class B extends A { static [Symbol.hasInstance](value: any) { return Function.prototype[Symbol.hasInstance].call(this, value); } }
console.log(new B() instanceof B, (new A() as any) instanceof B, Function.prototype[Symbol.hasInstance].call({} as any, 1));
`);
    expect(out.trim()).toBe("true false false");
  });

  it("a Buffer is a Uint8Array, and is made from one", async () => {
    const out = await compileAndRun(`
const bytes = new Uint8Array([1, 2, 3, 4]);
console.log(Buffer.from(bytes).toString("hex"), Buffer.from(bytes.subarray(1)).toString("hex"), Buffer.from(bytes.buffer, 1, 2).toString("hex"), Buffer.concat([bytes, Buffer.from("a")]).length);
const text = Buffer.from("h\u00e9");
console.log(text instanceof Uint8Array, Buffer.isBuffer(bytes), new TextDecoder().decode(text).length, new Uint8Array(text).length, text.byteLength, [...text.subarray(0, 1)].join());
`);
    expect(out.trim().split("\n").map(l => l.trim())).toEqual(["01020304 020304 0203 5", "true false 2 3 3 104"]);
  });

  it("Object.fromEntries takes any iterable", async () => {
    const out = await compileAndRun(`
const headers = new Headers({ "X-B": "1", a: "2" });
console.log(JSON.stringify([Object.fromEntries(headers), Object.fromEntries(new Map([["k", 1]])), Object.fromEntries(new URLSearchParams("q=1")), Object.fromEntries([["z", 1]])]));
`);
    expect(out.trim()).toBe('[{"a":"2","x-b":"1"},{"k":1},{"q":"1"},{"z":1}]');
  });

  it("spawn gives streams, an environment, signals and errors", async () => {
    const out = await compileAndRun(`
import { spawn } from "node:child_process";
const run = (command: string, args: string[], options?: any) => new Promise<void>(done => {
  const child = spawn(command, args, options);
  const log: string[] = [];
  let out = "";
  child.stdout?.on("data", (data: any) => { out += data; });
  for (const name of ["spawn", "error", "exit", "close"]) child.on(name, (a: any, b: any) => {
    log.push([name, a?.code ?? a, b].filter(v => v != null).join(" "));
    if (name === "close") { console.log(log.join(), JSON.stringify(out)); done(); }
  });
  if (options?.input) child.stdin.end(options.input);
  if (options?.kill) child.kill(options.kill);
});
(async () => {
  await run("cat", [], { input: "h\u00e9" });
  await run("sh", ["-c", "echo $A; pwd; exit 3"], { env: { A: "x", PATH: "/bin:/usr/bin" }, cwd: "/", stdio: ["ignore", "pipe", "ignore"] });
  await run("sleep", ["5"], { kill: "SIGTERM" });
  await run("no-such-program", []);
})();
`, "test.ts", {}, { lowerAsync: true });
    expect(out.trim().split("\n").map(l => l.trim())).toEqual([
      'spawn,exit 0,close 0 "h\u00e9"', 'spawn,exit 3,close 3 "x\\n/\\n"', 'spawn,exit SIGTERM,close SIGTERM ""', 'error ENOENT,close -2 ""']);
  });

  it("the body of a response arrives in chunks", async () => {
    const out = await compileAndRun(`
import http from "node:http";
const server = http.createServer((req: any, res: any) => {
  if (req.url === "/echo") { let body = ""; req.on("data", (c: any) => { body += c; }); req.on("end", () => res.end(JSON.stringify([req.headers["content-type"], req.headers["x-a"], body]))); return; }
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write("data: 1\\n\\n");
  setTimeout(() => res.end("data: 2\\n\\n"), 300);
});
server.listen(0, async () => {
  const url = "http://localhost:" + server.address().port;
  const start = Date.now(), seen: string[] = [], decoder = new TextDecoder();
  let first = 0;
  for await (const chunk of (await fetch(url)).body as any) { first ||= Date.now() - start; seen.push(decoder.decode(chunk).trim()); }
  console.log(seen.join(), first < Date.now() - start - 150);
  console.log(await (await fetch(url + "/echo", { method: "POST", body: new TextEncoder().encode("b"), headers: new Headers({ "Content-Type": "a/b", "X-A": "1" }) })).text());
  process.exit(0);
});
`, "test.ts", {}, { lowerAsync: true });
    expect(out.trim().split("\n").map(l => l.trim())).toEqual(["data: 1,data: 2 true", '["a/b","1","b"]']);
  });

  it("a server tells that it listens after listen() has returned", async () => {
    const out = await compileAndRun(`
import { createServer } from "node:http";
import { once } from "node:events";
(async () => {
  const server = createServer(async (req: any, res: any) => { await new Promise(r => setTimeout(r, 5)); res.end("late " + req.url); });
  const same = server.listen(0, "127.0.0.1", () => console.log("callback", same === server));
  await once(server, "listening");
  console.log(await (await fetch("http://127.0.0.1:" + server.address().port + "/a")).text());
  const hangs = createServer(() => {}).listen(0, "127.0.0.1");
  await once(hangs, "listening");
  const unanswered = fetch("http://127.0.0.1:" + hangs.address().port).then(() => "ended", () => "ended");
  await new Promise(r => setTimeout(r, 200));
  hangs.closeAllConnections();
  console.log(await unanswered);
  hangs.close();
  await once(hangs, "close");
  console.log("closed");
  hangs.close((error: any) => console.log(error.message));
  server.close(() => process.exit(0));
})();
`, "test.ts", {}, { lowerAsync: true });
    expect(out.trim().split("\n").map(l => l.trim())).toEqual(["callback true", "late /a", "ended", "closed", "Server is not running."]);
  });

  it("for await over a readable stream and over a request", async () => {
    const out = await compileAndRun(`
import { Readable } from "node:stream";
import { createServer } from "node:http";
import { once } from "node:events";
import { spawn } from "node:child_process";
(async () => {
  for await (const chunk of Readable.from(["a", "b"])) console.log(chunk);
  let text = "";
  for await (const chunk of spawn("echo", ["from a process"]).stdout) text += chunk;
  console.log(text.trim());
  const server = createServer(async (req: any, res: any) => { let body = ""; for await (const chunk of req) body += chunk; res.end(body + "!"); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  console.log(await (await fetch(url, { method: "POST", body: "sent" })).text(), await (await fetch(url)).text());
  server.close(() => process.exit(0));
})();
`, "test.ts", {}, { lowerAsync: true });
    expect(out.trim().split("\n").map(l => l.trim())).toEqual(["a", "b", "from a process", "sent! !"]);
  });

  it("static blocks of classes run, in order with the static fields", async () => {
    const out = await compileAndRun(`
let write: any;
const log: string[] = [];
class Base { static tag = "base"; static hello() { return "hello " + this.tag; } }
class P extends Base {
  static #secret = 3;
  static a = log.push("a");
  static { this.tag = "p"; log.push("block " + P.a + super.hello()); write = (i: any, v: any) => { i.v = v + P.#secret; }; }
  static b = log.push("b");
  v = 0;
}
const p = new P(); write(p, 4);
console.log(p.v, log.join("|"), Object.keys(P).join());
function local(x: number) {
  const C = class { static y = 1; static { const z = x + 1; for (const k of [1, 2]) this.y += k * z; } };
  return C.y;
}
console.log(local(1), local(2));
`);
    expect(out.trim().split("\n").map(l => l.trim())).toEqual(["7 a|block 1hello p|b a,tag,b", "7 10"]);
  });

  it("URLs of other schemes, URL.canParse and URL.parse", async () => {
    const out = await compileAndRun(`
for (const u of ["test://item", "test://item?b#c", "http://a.b"]) { const x = new URL(u); console.log(x.href, x.pathname, x.origin); }
console.log(URL.canParse("http://a"), URL.canParse("nope"), URL.canParse("/x", "http://a"), URL.parse("nope"), URL.parse("/x", "http://a").href);
`);
    expect(out.trim().split("\n").map(l => l.trim())).toEqual(["test://item  null", "test://item?b#c  null", "http://a.b/ / http://a.b", "true false true null http://a/x"]);
  });

  it("bodies: clone, bytes, a stream that is sent, and a response that is dropped", async () => {
    const out = await compileAndRun(`
import { createServer } from "node:http";
import { once } from "node:events";
(async () => {
  const given = new Response("h\u00e9", { status: 202, headers: { q: "1" } });
  const copy = given.clone();
  console.log(copy.status, copy.headers.get("q"), await copy.text(), (await given.bytes()).length);
  try { given.clone(); } catch (e: any) { console.log(e.name); }
  const server = createServer(async (req: any, res: any) => {
    let body = ""; for await (const chunk of req) body += chunk;
    if (req.url === "/drop") { res.on("close", () => console.log("closed")); res.destroy(); return; }
    res.end("got " + body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const body = new ReadableStream({ start(c: any) { c.enqueue(new TextEncoder().encode("in ")); c.enqueue(new TextEncoder().encode("pieces")); c.close(); } });
  console.log(await (await fetch(url, { method: "POST", body, duplex: "half" } as any)).text());
  console.log(await fetch(url + "/drop").then(r => r.text()).then(t => "ended" + t, () => "ended"));
  server.close(() => process.exit(0));
})();
`, "test.ts", {}, { lowerAsync: true });
    expect(out.trim().split("\n").map(l => l.trim())).toEqual(["202 1 h\u00e9 3", "TypeError", "got in pieces", "closed", "ended"]);
  });

  it("typed arrays move, copy and search as in Node", async () => {
    const out = await compileAndRun(`
const a = Uint8Array.of(1, 2, 3, 4, 5, 3);
console.log(a.lastIndexOf(3), a.findLast(x => x < 5), a.findLastIndex(x => x > 9), a.reduceRight((s, x) => s + x, ""), a.toReversed().join(), a.toSorted((x, y) => y - x).join(), a.with(-1, 9).join(), a.join());
a.copyWithin(0, 2, 4); console.log(a.join());
a.copyWithin(1, 0); console.log(a.join());
a.set(a.subarray(0, 4), 2); console.log(a.join());
const w = new Int32Array([1, 2, 3]); w.copyWithin(-1, 0); console.log(w.join());
try { a.set(a, 1); } catch (e: any) { console.log(e.name); }
`);
    expect(out.trim().split("\n").map(l => l.trim())).toEqual(["5 3 -1 354321 3,5,4,3,2,1 5,4,3,3,2,1 1,2,3,4,5,9 1,2,3,4,5,3", "3,4,3,4,5,3", "3,3,4,3,4,5", "3,3,3,3,4,3", "1,2,1", "RangeError"]);
  });

  it("the functions of Buffer can be listed", async () => {
    const out = await compileAndRun(`const keys: string[] = []; for (const key in Buffer) keys.push(key); console.log(["isBuffer", "from", "alloc"].every(k => keys.includes(k)), keys.includes("prototype"));`);
    expect(out.trim()).toBe("true false");
  });

  it("an EventTarget leaves onerror to the class that has it", async () => {
    const out = await compileAndRun(`
class Source extends EventTarget { calls = 0; onerror: any = null; fail() { const e = new Event("error"); this.onerror?.(e); this.dispatchEvent(e); } }
const source = new Source();
source.onerror = () => { source.calls++; };
source.fail();
console.log(source.calls);
`);
    expect(out.trim()).toBe("1");
  });

  it("import() of a module that Node has", async () => {
    const out = await compileAndRun(`
(async () => { const { join } = await import("node:path"); console.log(join("a", "b")); })();
`, "test.ts", {}, { lowerAsync: true });
    expect(out.trim()).toBe("a/b");
  });

  it("timers are objects, and MessageEvent has data", async () => {
    const out = await compileAndRun(`
const timer = setTimeout(() => console.log("fired"), 1);
console.log(typeof timer, typeof timer.unref, setInterval(() => {}, 1000).unref().hasRef());
const cleared = setTimeout(() => console.log("never"), 2);
clearTimeout(cleared);
clearTimeout(undefined);
const event = new MessageEvent("message", { data: { a: 1 }, lastEventId: "7" });
console.log(event.type, event.data.a, event.lastEventId, event instanceof Event);
`);
    expect(out.trim().split("\n").map(l => l.trim())).toEqual(["object function false", "message 1 7 true", "fired"]);
  });

  it("Request keeps its options, and its body is read once", async () => {
    const out = await compileAndRun(`
(async () => {
  const request = new Request("http://a.b/c", { method: "post", headers: new Headers({ A: "1" }), body: new TextEncoder().encode("h\u00e9") });
  console.log(request.url, request.method, request.headers.get("a"), request.signal.aborted, await request.clone().text(), (await request.arrayBuffer()).byteLength, request.bodyUsed);
  const copy = new Request(new Request("http://a.b/x", { headers: { q: "1" } }), { method: "PUT" });
  console.log(copy.url, copy.method, copy.headers.get("q"), copy.body);
  const json = Response.json({ a: undefined, b: new Date(0) }, { status: 201, headers: { q: "1" } });
  console.log(json.status, json.headers.get("content-type"), json.headers.get("q"), await json.text());
})();
`, "test.ts", {}, { lowerAsync: true });
    expect(out.trim().split("\n").map(l => l.trim())).toEqual(["http://a.b/c POST 1 false h\u00e9 3 true", "http://a.b/x PUT 1 null", '201 application/json 1 {"b":"1970-01-01T00:00:00.000Z"}']);
  });

  it("a [ in a character class, and classes without characters", async () => {
    const out = await compileAndRun(`
console.log(/^[;=?-[\\]_a-z]+$/.test("a[?_]"), /x[^]y/.test("x\\ny"), /x[]/.test("x]"));
`);
    expect(out.trim()).toBe("true true false");
  });

  it("#field in object, and replacing members of process", async () => {
    const out = await compileAndRun(`
class A { #x = 1; #m() { return 1; } static #s = 2; get #g() { return 1; } static is(o: any) { return [#x in o, #m in o, #g in o, o === A && #s in o].join(); } }
class B { #x = 1; static is(o: any) { return #x in o; } }
console.log(A.is(new A()), A.is({}), A.is(A), B.is(new B()));
try { A.is(1); } catch (e: any) { console.log(e.name); }
console.log(Object.keys(new A()).length, JSON.stringify(new A()));
(process as any).execPath = "/x"; (process as any).argv = [1]; console.log(process.execPath, process.argv.length);
const saved = process.env; (process as any).env = { ...process.env, QQ: "1" }; console.log(process.env.QQ, saved.QQ); (process as any).env = saved; console.log(process.env.QQ);
`);
    expect(out.trim()).toBe(`true,true,true,false false,false,false,false false,false,false,true true
TypeError
0 {}
/x 1
1 undefined
undefined`);
  });
});
