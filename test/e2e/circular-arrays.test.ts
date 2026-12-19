import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// join leaves out null, undefined and an array already being joined
const source = `
const a: any[] = [1, 2]; a.push(a); const d = (x: any, seen = new Map()): any => { if (x !== null && typeof x === "object") { if (seen.has(x)) return seen.get(x); let r: any; if (Array.isArray(x)) { r = []; seen.set(x, r); x.forEach((it, i) => { r[i] = d(it, seen); }); } return r; } return x; };
const r = d(a); console.log(r[0], r[1], r[2] === r, String(a), a.join("-")); try { JSON.stringify(a); } catch (e: any) { console.log(e.name, e.message.split("\\n")[0]); } const ob: any = {}; ob.self = ob; try { JSON.stringify(ob); } catch (e: any) { console.log(e.name, e.message.split("\\n")[0]); }
`;
const expected = `
1 2 true 1,2, 1-2-
TypeError Converting circular structure to JSON
TypeError Converting circular structure to JSON
`.trim();

describe("an array that contains itself", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`joins and prints${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
