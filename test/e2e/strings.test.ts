import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("String methods", () => {
  it("string length", async () => {
    const output = await compileAndRun(`console.log("hello".length);`);
    expect(output.trim()).toBe("5");
  });

  it("string toUpperCase and toLowerCase", async () => {
    const output = await compileAndRun(`
      console.log("hello".toUpperCase());
      console.log("WORLD".toLowerCase());
    `);
    expect(output.trim()).toBe("HELLO\nworld");
  });

  it("string indexOf", async () => {
    const output = await compileAndRun(`
      console.log("hello world".indexOf("world"));
      console.log("hello world".indexOf("xyz"));
    `);
    expect(output.trim()).toBe("6\n-1");
  });

  it("string slice", async () => {
    const output = await compileAndRun(`
      console.log("hello world".slice(0, 5));
      console.log("hello world".slice(6));
    `);
    expect(output.trim()).toBe("hello\nworld");
  });

  it("string split and join", async () => {
    const output = await compileAndRun(`
      const parts = "a-b-c".split("-");
      console.log(parts.join(", "));
    `);
    expect(output.trim()).toBe("a, b, c");
  });

  it("string includes", async () => {
    const output = await compileAndRun(`
      console.log("hello world".includes("world"));
      console.log("hello world".includes("xyz"));
    `);
    expect(output.trim()).toBe("true\nfalse");
  });

  it("string trim", async () => {
    const output = await compileAndRun(`console.log("  hello  ".trim());`);
    expect(output.trim()).toBe("hello");
  });

  it("string startsWith and endsWith", async () => {
    const output = await compileAndRun(`
      console.log("hello world".startsWith("hello"));
      console.log("hello world".endsWith("world"));
      console.log("hello world".startsWith("world"));
    `);
    expect(output.trim()).toBe("true\ntrue\nfalse");
  });

  it("string repeat", async () => {
    const output = await compileAndRun(`console.log("ha".repeat(3));`);
    expect(output.trim()).toBe("hahaha");
  });

  it("string charAt", async () => {
    const output = await compileAndRun(`console.log("hello".charAt(1));`);
    expect(output.trim()).toBe("e");
  });

  it("string replace", async () => {
    const output = await compileAndRun(`
      console.log("hello world".replace("world", "TypeScript"));
    `);
    expect(output.trim()).toBe("hello TypeScript");
  });

  it("string padStart and padEnd", async () => {
    const output = await compileAndRun(`
      console.log("5".padStart(3, "0"));
      console.log("hi".padEnd(5, "."));
    `);
    expect(output.trim()).toBe("005\nhi...");
  });
});
