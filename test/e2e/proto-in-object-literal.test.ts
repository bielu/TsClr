import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// it was defined as a property
const source = `
const p = { p() { return "P" + (this as any).n; } }; const o: any = { __proto__: p, n: 1 }; console.log(Object.getPrototypeOf(o) === p, Object.keys(o).join(), o.p()); const q: any = { n: 2, q() { return (super.p as any)(); } }; Object.setPrototypeOf(q, p); try { console.log(q.q()); } catch (e: any) { console.log(e.message); }
console.log(Object.getPrototypeOf({ __proto__: null } as any), Object.keys({ ["__proto__"]: 5 } as any).join(), JSON.stringify({ "__proto__": p, z: 1 } as any), Object.getPrototypeOf({ __proto__: 5 } as any) === Object.prototype);
`;
const expected = `
true n P1
P2
null __proto__ {"z":1} true
`.trim();

describe("__proto__ in an object literal", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`sets the prototype${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
