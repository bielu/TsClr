import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// zod 3's ZodError calls super() with no message and defines a message getter on its prototype
const source = `
class Issue extends Error {
  issues: string[];
  constructor(issues: string[]) { super(); this.name = "Issue"; this.issues = issues; }
  get message() { return JSON.stringify(this.issues); }
}
class Plain extends Error { constructor() { super(); this.name = "Plain"; } }
function run() {
  const a = new Issue(["x", "y"]);
  const b = new Plain();
  const c = new Error("given");
  const d = new Error(undefined);
  const e = new Error("");
  console.log([
    a.message, String(a), Object.getOwnPropertyNames(a).includes("message"),
    JSON.stringify(b.message), String(b), Object.getOwnPropertyNames(b).includes("message"),
    c.message, Object.getOwnPropertyNames(c).includes("message"),
    Object.getOwnPropertyNames(d).includes("message"), Object.getOwnPropertyNames(e).includes("message"),
  ].join("|"));
}
run();`;
const expected = ['["x","y"]', 'Issue: ["x","y"]', "false", '""', "Plain", "false", "given", "true", "false", "true"].join("|");

describe("an Error given no message has no own message property", () => {
  it("native", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
