import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The expected output is what Node prints; the order is not compared, because some lines come after an await
describe("block variable names", () => {
  for (const lowerAsync of [false, true]) {
    it("are separate in blocks, loops, handlers and the functions in them" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
const t = (n: string, f: () => any) => { try { console.log(n, JSON.stringify(f())); } catch (e: any) { console.log(n, "threw", e.constructor.name); } };
t("default of function", () => { { const k = 1; function f(a: any = k) { return a; } return f(); } });
t("default of arrow", () => { { const k = 1; const f = (a: any = k) => a; return f(); } });
t("default of method", () => { { const k = 1; class C { m(a: any = k) { return a; } } return new C().m(); } });
t("redeclared", () => { { const k = 1; function f() { const k = 2; return k; } const g = () => { let k = 3; return k; }; return [k, f(), g()]; } });
t("redeclared with parameter", () => { { const k = 1; const g = (a: any) => { let k = a; return k; }; return [k, g(4)]; } });
t("class", () => { { const k = 1; class C { v = k; m() { return k; } static s() { return k; } } return [new C().v, new C().m(), C.s()]; } });
t("class extends", () => { { const B = class { b() { return 5; } }; class C extends B { } return new C().b(); } });
t("for", () => { const r: any[] = []; { const k = 1; for (let k = 5; k < 7; k++) r.push(k); r.push(k); } return r; });
t("for of", () => { const r: any[] = []; { const k = 1; for (const k of [5, 6]) r.push(k); for (const k in { z: 1 }) r.push(k); r.push(k); } return r; });
t("for in function", () => { const k = 9; { const k = 1; const f = () => { const r: any[] = []; for (let k = 5; k < 6; k++) r.push(k); r.push(k); return r; }; return [f(), k]; } });
t("catch", () => { { const e = 1; try { throw 2; } catch (e) { return [e, (() => e)()]; } } });
t("catch outside", () => { { const e = 1; try { throw 2; } catch { return e; } } });
t("try", () => { const k = 0; try { const k = 1; const f = (a: any = k) => { const j = k; { const k = 2; return [a, j, k]; } }; return f(); } finally { if (k !== 0) console.log("wrong"); } });
t("try class", () => { try { const k = 1; class C { m(a: any = k) { return [a, k]; } } return new C().m(); } finally { } });
t("catch param shadowed", () => { try { throw 1; } catch (e) { const f = (e: any) => e; const g = () => { const e = 3; return e; }; return [e, f(2), g()]; } });
t("shorthand", () => { { const k = 1; const o = { k, m() { return k; }, get g() { return k; } }; return [o.k, o.m(), o.g]; } });
t("typeof", () => { { const k = 1; return typeof k + \`\${k}\` + [...[k]].length; } });
t("function name", () => { { const k = 1; const f = function k() { return typeof k; }; return [k, f()]; } });
t("assign", () => { let k = 0; { let k = 1; k += 2; k++; [k] = [k + 1]; ({ a: k = 1 } = { a: k + 1 } as any); if (k !== 6) return k; } return k; });
t("switch", () => { const k = 0; switch (1 as number) { case 1: { const k = 1; return [k, (() => k)()]; } } return k; });
t("labelled", () => { const k = 0; a: { const k = 1; if (k) break a; } return k; });
t("var in block", () => { { var v = 1; let w = v; { var v = 2; } return [v, w]; } });
t("arguments and eval names", () => { { const length = 3; const name = "n"; return [length, name, [1].length]; } });
t("order", () => { { const r = f(); function f() { return 1; } return r; } });
t("destructured", () => { { const { a, b: { c = a } } = { a: 1, b: {} } as any; const f = ({ a: z = c, ...r }: any) => [z, r]; return f({ q: 1 }); } });
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`default of function 1
default of arrow 1
default of method 1
redeclared [1,2,3]
redeclared with parameter [1,4]
class [1,1,1]
class extends 5
for [5,6,1]
for of [5,6,"z",1]
for in function [[5,1],1]
catch [2,2]
catch outside 1
try [1,1,2]
try class [1,1]
catch param shadowed [1,2,3]
shorthand [1,1,1]
typeof "number11"
function name [1,"function"]
assign 0
switch [1,1]
labelled 0
var in block [2,1]
arguments and eval names [3,"n",1]
order 1
destructured [1,{"q":1}]`.split("\n").sort());
    }, 120000);
  }

  for (const lowerAsync of [false, true]) {
    it("stay separate in a catch, with a pattern too" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
const t = (n: string, f: () => any) => { try { console.log(n, JSON.stringify(f())); } catch (e: any) { console.log(n, "threw", e.constructor.name); } };
t("self in nested block", () => { if (true) { function h(n: number): any { return n ? h(n - 1) : "end"; } return h(2); } });
t("siblings in nested block", () => { { function a(n: number): any { return n ? b(n - 1) : "a"; } function b(n: number): any { return n ? a(n - 1) : "b"; } return a(3); } });
t("catch pattern", () => { try { throw { message: "m", a: [1] }; } catch ({ message, a: [x] }: any) { return [message, (() => x)()]; } });
t("catch let", () => { const k = 0; try { throw 1; } catch { const k = 1; if ((() => k)() !== 1) return "bad"; } finally { const k = 2; if (k !== 2) console.log("bad"); } return k; });
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`self in nested block "end"
siblings in nested block "b"
catch pattern ["m",1]
catch let 0`.split("\n").sort());
    }, 120000);
  }
});
