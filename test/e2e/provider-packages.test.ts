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
