import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Whole numbers of up to 64 bits get their digits directly; larger ones go through a BigInteger. The expected values are those of Node.
describe("numbers and bigints as text in another radix", () => {
  it("does what Node does", async () => {
    const out = await compileAndRun(String.raw`
      console.log([0,-0,255,-255,1.5,-0.1,2**53-1,2**63,2**64-2048,2**64,2**70,1e21].map(n=>n.toString(16)).join(" "));
      console.log([2**64-2048,2**64,-(2**63)].map(n=>n.toString(2)).join(" "));
      console.log([0n,-255n,2n**64n-1n,2n**64n,-(2n**64n),-(2n**64n-1n)].map(n=>n.toString(36)).join(" "));
      console.log((2n**64n-1n).toString(2).length,(-(2n**64n-1n)).toString(2).length);
    `);
    expect(out.trim().split(/\r?\n/)).toEqual([
      "0 0 ff -ff 1.8 -0.1999999999999a 1fffffffffffff 8000000000000000 fffffffffffff800 10000000000000000 400000000000000000 3635c9adc5dea00000",
      "1111111111111111111111111111111111111111111111111111100000000000 10000000000000000000000000000000000000000000000000000000000000000 -1000000000000000000000000000000000000000000000000000000000000000",
      "0 -73 3w5e11264sgsf 3w5e11264sgsg -3w5e11264sgsg -3w5e11264sgsf",
      "64 65",
    ]);
  });
});
