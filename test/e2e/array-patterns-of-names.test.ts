import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// A pattern of plain names, as [key, value], reads a plain array without an iterator or a cursor; arrays hold their elements
// themselves, and an array literal keeps the ones made for it. Everything else goes through the iterator, as in Node.
describe("array patterns of names, and the storage of arrays", () => {
  it("does what Node does", async () => {
    const out = await compileAndRun(String.raw`
      var out = [];
      function show(name, f) { try { out.push(name + ":" + f()); } catch (e) { out.push(name + "!" + e.constructor.name); } }
      show("pair", function () { const [a, b] = [1, 2]; return a + "," + b; });
      show("short", function () { const [a, b, c] = [1]; return a + "," + b + "," + c; });
      show("gaps", function () { const [, a, , b] = [1, 2, 3, 4]; return a + "," + b; });
      show("hole", function () { const [a, b] = [, 5]; return a + "," + b; });
      show("none", function () { const [] = [1]; return "ok"; });
      show("null", function () { const [a] = null; return a; });
      show("number", function () { const [a] = 5; return a; });
      show("string", function () { const [a, b] = "hé"; return a + b; });
      show("map", function () { let s = ""; for (const [k, v] of new Map([["x", 1], ["y", 2]])) s += k + v; return s; });
      show("set", function () { let s = ""; for (const [k, v] of new Set(["q"]).entries()) s += k + v; return s; });
      show("entries", function () { let s = ""; for (const [k, v] of Object.entries({ a: 1, get b() { return "g"; }, 7: "n" })) s += k + v; return s; });
      show("reduce", function () { return Object.entries({ a: 1, b: 2 }).reduce((s, [k, v]) => s + k + v, ""); });
      show("closed", function () {
        let log = ""; const it = { [Symbol.iterator]() { let i = 0; return { next() { log += "n"; return { done: false, value: i++ }; }, return() { log += "r"; return {}; } }; } };
        const [a, b] = it; const [] = it; return log + a + b;
      });
      show("ended", function () {
        let log = ""; const it = { [Symbol.iterator]() { let i = 0; return { next() { log += "n"; return { done: i++ > 0, value: i }; }, return() { log += "r"; return {}; } }; } };
        const [a, b, c] = it; return log + a + b + c;
      });
      show("generator", function () { let log = ""; function* g() { try { yield 1; yield 2; yield 3; } finally { log += "f"; } } const [a, b] = g(); return a + "," + b + log; });
      show("own iterator", function () { const x = [1, 2]; x[Symbol.iterator] = function* () { yield "o"; }; const [a, b] = x; return a + "," + b; });
      show("subclass", function () { class L extends Array { *[Symbol.iterator]() { yield "l"; } } const l = new L(); l.push(1); const [a] = l; return a; });
      show("extra", function () { const x = [1, 2]; x.name = "n"; const [a, b] = x; return a + "," + b; });
      show("default", function () { const x = [1]; const [a, b = (x.push(9), "d"), c] = x; return a + "," + b + "," + c; });
      show("rest", function () { const [a, ...r] = [1, 2, 3]; return a + "," + r.length + r; });
      show("nested", function () { const [[a, b], { c }] = [[1, 2], { c: 3 }]; return "" + a + b + c; });
      show("swap", function () { let a = 1, b = 2; [a, b] = [b, a]; return a + "," + b; });
      show("same", function () { const x = [1, 2]; let [a, b] = x; a = 9; return x + "," + a + b; });
      show("literals", function () { const all = []; for (let i = 0; i < 3; i++) all.push([i, i + 1]); all[0].push(7); all[1][0] = "w"; return JSON.stringify(all); });
      show("grow", function () { const x = [1]; for (let i = 0; i < 9; i++) x.push(i); x.splice(1, 3); x.shift(); x.unshift("u"); return x.length + ":" + x + ":" + x.pop() + x.pop() + x.length; });
      show("empty", function () { const x = []; const y = []; x.push(1); return x.length + "," + y.length + "," + y.pop() + y[0]; });
      show("length", function () { const x = [1, 2, 3, 4]; x.length = 1; const [a, b] = x; x.length = 3; return a + "," + b + "," + x[1] + "," + (1 in x) + "," + x.length; });
      show("past", function () { const x = [1, 2, 3]; x.pop(); return x[2] + "," + x.at(-1) + "," + (2 in x) + "," + x.indexOf(3); });
      show("concat", function () { const x = [1, 2, 3]; x.pop(); const y = x.concat(x, [[4]]); x[0] = "c"; return JSON.stringify(y); });
      show("frozen", function () { const x = Object.freeze([1, 2]); const [a] = x; return a + ":" + x.length; });
      var kept = Array.prototype[Symbol.iterator];
      Array.prototype[Symbol.iterator] = function* () { yield "patched"; };
      show("patched", function () { const [a, b] = [1, 2]; return a + "," + b; });
      Array.prototype[Symbol.iterator] = kept;
      show("restored", function () { const [a, b] = [1, 2]; return a + "," + b; });
      console.log(out.join("|"));
    `, "main.ts", {}, { lowerAsync: true });
    expect(out.replace(/\r/g, "").trim()).toBe("pair:1,2|short:1,undefined,undefined|gaps:2,4|hole:undefined,5|none:ok|null!TypeError|number!TypeError|string:hé|map:x1y2|set:qq|entries:7na1bg|reduce:a1b2|closed:nnrr01|ended:nn1undefinedundefined|generator:1,2f|own iterator:o,undefined|subclass:l|extra:1,2|default:1,d,undefined|rest:1,22,3|nested:123|swap:2,1|same:1,2,92|literals:[[0,1,7],[\"w\",2],[2,3]]|grow:7:u,3,4,5,6,7,8:875|empty:1,0,undefinedundefined|length:1,undefined,undefined,false,3|past:undefined,2,false,-1|concat:[1,2,1,2,[4]]|frozen:1:2|patched:patched,undefined|restored:1,2");
  }, 120000);
});
