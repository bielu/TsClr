import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";
import { lowerAsync } from "../../src/TsClr/compiler/lower-async";
import { RUNTIME_ASYNC, RUNTIME_GENERATOR, RUNTIME_ASYNC_GENERATOR } from "../../src/TsClr/emit/constants";

// .NET suspends most async functions by itself (runtime async); Babel's state machine is only for what .NET cannot do
describe("which async functions .NET suspends", () => {
  const usesRuntime = (source: string): boolean => lowerAsync("main.ts", source).includes(RUNTIME_ASYNC);

  it("takes functions, arrows, methods, for await, and await anywhere in a try statement", () => {
    expect(usesRuntime("async function f() { await g(); }")).toBe(true);
    expect(usesRuntime("const f = async (x) => await x;")).toBe(true);
    expect(usesRuntime("class C { async m() { try { await this.n(); } catch {} } }")).toBe(true);
    expect(usesRuntime("async function f(x) { for await (const y of x) g(y); }")).toBe(true);
    expect(usesRuntime("async function f() { try { g(); } catch { await h(); } }")).toBe(true);
    expect(usesRuntime("async function f() { try { g(); } finally { await h(); } }")).toBe(true);
  });

  it("takes generators, sync and async, and loop bodies that yield for them", () => {
    expect(lowerAsync("main.ts", "async function* f() { yield 1; }")).toContain(RUNTIME_ASYNC_GENERATOR);
    expect(lowerAsync("main.ts", "function* f() { yield 1; }")).toContain(RUNTIME_GENERATOR);
    expect(usesRuntime("function* f() { for (let i = 0; i < 3; i++) { g(() => i); yield i; } }")).toBe(true);
  });

  it("finds the function again when it has many destructured parameters", async () => {
    const source = "const f = async ({ a, b, c: { d }, ...rest }, [e] = [5]) => a + b + d + e + await rest.g; f({ a: 1, b: 2, c: { d: 3 }, g: 4 }).then(v => console.log(v));";
    expect((await compileAndRun(source, "main.ts", {}, { lowerAsync: true })).trim()).toBe("15");
  }, 120000);
});
