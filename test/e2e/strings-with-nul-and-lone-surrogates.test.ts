import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// An IL string literal ends at NUL and cannot hold a lone surrogate; iteration goes by code point
const source = `
const z = "a\\0b"; console.log(z.length, z.charCodeAt(1), "abc".includes("\\0"), ["a", "b"].join("\\0").length, "\\x00".length, \`x\\0y\`.split("\\0").join("|"), "\\0" === "", "\\u0001\\ud800".length, "\\ud800".charCodeAt(0), "\\ud800" < "\\ue000", JSON.stringify("\\ud801\\0"));
const o: any = { "k\\0": 1 }; console.log(o["k\\0"], Object.keys(o)[0].length, /\\0/.test("a\\0"), "é\\ud83d\\ude00".length); console.log([..."\\ud800x\\ud83d\\ude00"].map((ch) => ch.codePointAt(0)).join(), "\\ud800\\udc00".codePointAt(0), "\\ud801".codePointAt(0));
const s5 = "\\ud800x\\ud83d\\ude00"; console.log(s5.length, [...s5].length, Array.from(s5).length, [..."x\\ud83d\\ude00"].length, [..."\\ud800x"].length); let q = 0; for (const c of s5) q++; console.log(q); console.log("\\ud83d\\ude00".codePointAt(0), s5.charCodeAt(2), s5.charCodeAt(3), s5.codePointAt(2));
`;
const expected = `
3 0 false 3 1 x|y false 2 55296 true "\\ud801\\u0000"
1 2 true 3
55296,120,128512 65536 55297
4 3 3 2 2
3
128512 55357 56832 128512
`.trim();

describe("strings ldstr cannot hold", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`keeps NUL characters and lone surrogates${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
