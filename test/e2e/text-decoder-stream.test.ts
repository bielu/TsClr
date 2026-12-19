import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// a character split over two chunks came out as replacement characters
const source = `
const b = new TextEncoder().encode("żółć €😀"); const d = new TextDecoder(); let s = ""; const parts: string[] = []; for (const x of b) { const t = d.decode(new Uint8Array([x]), { stream: true }); parts.push(t); s += t; } s += d.decode(); console.log(s, JSON.stringify(parts));
console.log(JSON.stringify(new TextDecoder().decode(new Uint8Array([0xef, 0xbb, 0xbf, 65]))), new TextDecoder("utf-8", { ignoreBOM: true }).decode(new Uint8Array([0xef, 0xbb, 0xbf, 65])).length, JSON.stringify(new TextDecoder().decode(new Uint8Array([65, 0xc3]))), JSON.stringify(new TextDecoder().decode()));
try { new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array([0xff])); } catch (e: any) { console.log(e.name, e instanceof TypeError, e.message); } try { new TextDecoder("nope"); } catch (e: any) { console.log(e.name, e.message); }
const f = new TextDecoder("UTF-8", { fatal: true }); console.log(f.encoding, f.fatal, f.ignoreBOM, new TextDecoder("utf-16le").decode(new Uint8Array([65, 0, 66, 0])), new TextDecoder().decode(b.buffer.slice(0, 2)), new TextDecoder().decode(b.subarray(2, 4)), new TextDecoder().decode(new Uint16Array([0x4141, 0x4242])));
`;
const expected = `
żółć €😀 ["","ż","","ó","","ł","","ć"," ","","","€","","","","😀"]
"A" 2 "A�" ""
TypeError true The encoded data was not valid for encoding utf-8
RangeError The "nope" encoding is not supported
utf-8 true false AB ż ó AABB
`.trim();

describe("TextDecoder", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`keeps the bytes of an incomplete character for the next chunk${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
