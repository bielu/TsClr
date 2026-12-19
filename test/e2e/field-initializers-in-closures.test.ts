import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Field initializers run in the constructor, static ones where the class is defined: both capture
const source = `
function mk(k: any) { const f = () => { let L: any; L = class { v = k; }; return new L().v; }; return f(); } try { console.log(mk(1)); } catch (e: any) { console.log("ERR", e.message); }
function mk2(k: any) { let L: any; return (() => { switch (1) { case 1: L = class L { k = k; }; } return new L().k; })(); } try { console.log(mk2(1)); } catch (e: any) { console.log("ERR", e.message); }
function mk3(k: any) { return (() => { class L { v = k; } return new L().v; })(); } try { console.log(mk3(1)); } catch (e: any) { console.log("ERR", e.message); }
function mk4(k: any) { return (() => { class L { static v = k; } return (L as any).v; })(); } try { console.log(mk4(1)); } catch (e: any) { console.log("ERR", e.message); }
function mk5(p: any) { const B = class { q = 1; }; return (() => { const C = class extends (p ? B : Object) { w = [p].map((x) => x + 1)[0]; static s = \`\${p}!\`; }; const c: any = new C(); return [c.q, c.w, (C as any).s].join(); })(); } try { console.log(mk5(1)); } catch (e: any) { console.log("ERR", e.message); }
const gg = 5; function mk6() { class A { a = gg; b = () => gg + this.a; } return new A().b(); } console.log(mk6());
`;
const expected = `
1
1
1
1
1,2,1!
10
`.trim();

describe("a field initializer in a nested class", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`reads the variables of the functions around it${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
