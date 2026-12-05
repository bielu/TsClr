import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("require() of a module of the same assembly", () => {
  it("returns module.exports, running the module first if it has not run", async () => {
    // The files are listed before what they require, so each require runs its target
    const out = await compileAndRun(`
      import lazy from "./lazy.js";
      import twice from "./uses.js";
      console.log(twice(4), lazy());
    `, "main.ts", {
      "uses.js": `var double = require("./double"); var names = require("./names.js");
        module.exports = function (n) { return names.label + double(n); };`,
      "lazy.js": `module.exports = function () { return require("./names").label; };`,
      "double.js": `module.exports = function (n) { return n * 2; };`,
      "names.js": `exports.label = "n=";`,
    });
    expect(out.trim()).toBe("n=8 n=");
  }, 120000);

  it("gives a cycle the exports set so far", async () => {
    const out = await compileAndRun(`
      import first from "./first.js";
      console.log(first.seen, first.late);
    `, "main.ts", {
      "first.js": `exports.early = 1; var second = require("./second"); exports.late = 2; exports.seen = second.seen;`,
      "second.js": `var first = require("./first"); exports.seen = first.early + ":" + first.late;`,
    });
    expect(out.trim()).toBe("1:undefined 2");
  }, 120000);
});
