import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("the BigInt function", () => {
  it("converts numbers and strings, and truncates", async () => {
    const out = await compileAndRun(`
      const prime = BigInt("0x9E3779B1");
      console.log(String(prime), String(BigInt(5) << BigInt(64)), typeof BigInt(true));
      console.log(String(BigInt.asUintN(8, BigInt(-1))), String(BigInt.asIntN(8, BigInt(255))));
    `);
    expect(out.trim()).toBe("2654435761 92233720368547758080 bigint\n255 -1");
  }, 120000);
});
