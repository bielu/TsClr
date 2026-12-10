import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
function run() {
  const a: any[] = ["x", "y", "z"];
  const r = delete a[1];
  const seen: string[] = [];
  a.forEach((v, i) => seen.push(i + v));
  const b = [1, 2, 3]; delete b[2];
  const c = ["a", "b", "c"]; const spaces = [0, 2]; while (spaces.length) delete c[spaces.pop()!];
  const sparse: number[] = []; sparse[3] = 7;
  const out = [
    r, a.length, JSON.stringify(a), 1 in a, 0 in a, a[1], Object.keys(a).join(","),
    seen.join(","), JSON.stringify(a.map((v) => v + "!")), JSON.stringify(a.filter(() => true)),
    a.some((v) => v === undefined), a.every((v) => typeof v === "string"),
    b.length, JSON.stringify(b), JSON.stringify(c), c.filter((x) => x).length,
    sparse.length, 1 in sparse, 3 in sparse, Object.keys(sparse).join(","),
    a.reduce((acc: string, v: string) => acc + v, ""),
  ];
  a[1] = "back";
  out.push(1 in a, Object.keys(a).join(","));
  console.log(out.join("|"));
}
run();`;
const expected = [
  "true", "3", '["x",null,"z"]', "false", "true", "", "0,2",
  "0x,2z", '["x!",null,"z!"]', '["x","z"]',
  "false", "true",
  "3", "[1,2,null]", '[null,"b",null]', "1",
  "4", "false", "true", "3",
  "xz",
  "true", "0,1,2",
].join("|");

describe("delete on an array element leaves a hole", () => {
  it("native", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
