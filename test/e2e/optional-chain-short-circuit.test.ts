import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// §13.3.9: an optional chain short-circuits as a whole, so a?.b.c.d is undefined when a is, and does not read .c of undefined
const source = `
function run() {
  const none: any = undefined;
  const some: any = { b: { c: { d: 4 }, f(x: number) { return { g: x + 1 }; }, arr: [1, 2] } };
  const calls: string[] = [];
  const spy: any = { get b() { calls.push("b"); return { c: 1 }; } };
  const out: string[] = [];
  const t = (f: () => unknown) => { try { out.push(String(f())); } catch (e: any) { out.push("throws"); } };
  t(() => none?.b.c.d);
  t(() => some?.b.c.d);
  t(() => none?.["b"].c);
  t(() => some?.["b"].c.d);
  t(() => none?.b.f(1));
  t(() => some?.b.f(1).g);
  t(() => none?.b.f(1).g);
  t(() => none?.b.f?.(1).g);
  t(() => some?.b.nope?.(1));
  t(() => none?.b.arr[0]);
  t(() => some?.b.arr[1]);
  t(() => (none?.b).c);
  t(() => none?.b.c ?? "dflt");
  t(() => spy?.b.c);
  t(() => none?.b?.c.d);
  t(() => some.b?.c.d);
  t(() => some.x?.c.d);
  out.push(calls.join(","));
  console.log(out.join("|"));
}
run();`;
const expected = [
  "undefined", "4", "undefined", "4", "undefined", "2", "undefined", "undefined", "undefined", "undefined", "2",
  "throws", "dflt", "1", "undefined", "4", "undefined", "b",
].join("|");

describe("optional chains short-circuit as a whole", () => {
  it("native", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
