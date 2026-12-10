import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
function run() {
  const floats = ["-1e", "-1e+", "1.5abc", "  12px", ".5", "-.5e1", "1e", "e5", "Infinityx", "-Infinity", "+3", "0x10", "-", "", "1e1000", "12.", "-0"];
  const ints = ["12.5px", "0x1f", " 42 ", "-7e2", "08", "abc", "-0"];
  const out = [
    floats.map((c) => String(parseFloat(c))).join(","),
    floats.map((c) => String(Number.parseFloat(c))).join(","),
    ints.map((c) => String(parseInt(c))).join(","),
    String(parseInt("ff", 16)) + "," + String(parseInt("0xff", 16)) + "," + String(parseInt("z", 36)) + "," + String(parseInt("11", 2)) + "," + String(parseInt("12", 1)) + "," + String(Number.parseInt("7", 8)),
    String(Object.is(parseFloat("-0"), -0)),
  ];
  console.log(out.join("|"));
}
run();`;
const expected = [
  "-1,-1,1.5,12,0.5,-5,1,NaN,Infinity,-Infinity,3,0,NaN,NaN,Infinity,12,0",
  "-1,-1,1.5,12,0.5,-5,1,NaN,Infinity,-Infinity,3,0,NaN,NaN,Infinity,12,0",
  "12,31,42,-7,8,NaN,0",
  "255,255,35,3,NaN,7",
  "true",
].join("|");

describe("parseFloat and parseInt read the longest valid prefix", () => {
  it("native", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
