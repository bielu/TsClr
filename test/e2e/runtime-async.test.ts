import { describe, it, expect } from "vitest";
import { lowerAsync } from "../../src/TsClr/compiler/lower-async";
import { RUNTIME_ASYNC } from "../../src/TsClr/emit/constants";

// .NET suspends most async functions by itself (runtime async); Babel's state machine is only for what .NET cannot do
describe("which async functions .NET suspends", () => {
  const usesRuntime = (source: string): boolean => lowerAsync("main.ts", source).includes(RUNTIME_ASYNC);

  it("takes functions, arrows, methods and await in a try block", () => {
    expect(usesRuntime("async function f() { await g(); }")).toBe(true);
    expect(usesRuntime("const f = async (x) => await x;")).toBe(true);
    expect(usesRuntime("class C { async m() { try { await this.n(); } catch {} } }")).toBe(true);
  });

  it("leaves generators, for await and await in catch or finally to Babel", () => {
    expect(usesRuntime("async function* f() { yield 1; }")).toBe(false);
    expect(usesRuntime("async function f(x) { for await (const y of x) g(y); }")).toBe(false);
    expect(usesRuntime("async function f() { try { g(); } catch { await h(); } }")).toBe(false);
    expect(usesRuntime("async function f() { try { g(); } finally { await h(); } }")).toBe(false);
  });
});
