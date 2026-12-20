import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The expected output is what Node prints
describe("unhandled rejections", () => {
  for (const lowerAsync of [false, true]) {
    it("are events of process" + (lowerAsync ? ", with async functions lowered" : ""), async () => {
      const out = await compileAndRun(`
process.on("unhandledRejection", (reason: any, p: any) => { console.log("unhandled", reason.message, p instanceof Promise); });
process.on("rejectionHandled", () => console.log("handled later"));
Promise.reject(new Error("a"));
const late = Promise.reject(new Error("b")); setTimeout(() => late.catch(() => console.log("caught b")), 20);
const soon = Promise.reject(new Error("c")); Promise.resolve().then(() => soon.catch(() => console.log("caught c")));
(async () => { throw new Error("d"); })();
setTimeout(() => console.log("end"), 50);
export {};
`, "test.ts", {}, { lowerAsync });
      expect(out.trim().split("\n").sort()).toEqual(`caught c
unhandled a true
unhandled b true
unhandled d true
caught b
handled later
end`.split("\n").sort());
    }, 120000);
  }
});
