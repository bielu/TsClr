import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// name and constructor come from the prototype; message and stack are not enumerable
const source = `
try { (null as any).x; } catch (e: any) { console.log(e.name, e.constructor === TypeError, Object.keys(e).length, JSON.stringify(e), Object.prototype.hasOwnProperty.call(e, "name"), e instanceof TypeError, String(e).split(" ")[0], { ...e }.message); }
try { [].reduce((a: any) => a); } catch (e: any) { console.log(e.constructor.name, e.message); } const c = new AbortController(); c.abort(); console.log(c.signal.reason.name, "a".constructor === String, (5).constructor.name, new (new Map([["a", 1]]).constructor as any)([["b", 2]]).get("b"));
class E2 extends Error {} const e2 = new E2("m"); console.log(e2.constructor.name, e2.name); for (const k in new Date()) console.log("leak", k);
`;
const expected = `
TypeError true 0 {} false true TypeError: undefined
TypeError Reduce of empty array with no initial value
AbortError true Number 2
E2 Error
`.trim();

describe("an error thrown by the runtime", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`has no enumerable properties${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
