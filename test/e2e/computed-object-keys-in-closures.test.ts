import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Computed keys count as references, so their variables are captured
const source = `
async function f() { const order = ["a", "b"]; const r = [1, 2].map((m, i) => ({ [order[i]]: { m } })); const [pending] = [{ id: "p" }]; const g = (v: any) => v === 1 ? v : { [pending.id ?? ""]: v }; return JSON.stringify([r, g(2)]); }
f().then(console.log); function h() { const k = { a: "z" }; const o = () => ({ [k.a]: 1, [k?.a + 1]: 2, [\`\${k.a}3\`]: 3, get [k.a + "g"]() { return 4; }, [k.a + "m"]() { return 5; } }); return JSON.stringify(o()); } console.log(h());
`;
const expected = `
{"z":1,"z1":2,"z3":3,"zg":4}
[[{"a":{"m":1}},{"b":{"m":2}}],{"p":2}]
`.trim();

describe("a computed object key in a nested function", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`reads the variable of the function around it${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
