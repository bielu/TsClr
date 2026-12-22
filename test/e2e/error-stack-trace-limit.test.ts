import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Error.stackTraceLimit as in V8: code that throws errors for control flow (LangGraph's EmptyChannelError) sets it to 0 around the
// construction, so that no stack is walked, and puts the old value back
describe("Error.stackTraceLimit", () => {
  it("says how much stack a new error keeps", async () => {
    const out = await compileAndRun(String.raw`
      const out = [];
      out.push(typeof Error.stackTraceLimit + " " + Error.stackTraceLimit);
      function deep(n) { return n === 0 ? new Error("deep") : deep(n - 1); }
      const full = deep(15).stack.split("\n").length;
      out.push(full > 1 && full <= 11);
      class ControlError extends Error {
        constructor(message) {
          const previous = Error.stackTraceLimit;
          Error.stackTraceLimit = 0;
          super(message);
          Error.stackTraceLimit = previous;
          this.name = "ControlError";
        }
      }
      const cheap = new ControlError("empty");
      out.push(cheap.stack.split("\n").length, cheap.message, cheap instanceof ControlError, Error.stackTraceLimit);
      out.push(deep(3).stack.split("\n").length > 1);
      Error.stackTraceLimit = 2;
      out.push(deep(5).stack.split("\n").length);
      Error.stackTraceLimit = -1;
      out.push(new Error("none").stack.split("\n").length);
      Error.stackTraceLimit = 10;
      console.log(out.join("\n"));
    `);
    expect(out.replace(/\r/g, "").trim()).toBe(String.raw`
number 10
true
1
empty
true
10
true
3
1`.trim());
  }, 120000);
});
