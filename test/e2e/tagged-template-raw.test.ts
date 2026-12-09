import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// The sources are written with @ for a backtick and BS for a backslash, so that the escapes in them are the test's own
const source = (text: string) => text.split("@").join("`").split("BS").join(String.fromCharCode(92));

describe("the strings a tag function receives", () => {
  it("have a raw array of the strings as written, next to the cooked ones", async () => {
    const o = await compileAndRun(source(`
      function tag(s: TemplateStringsArray, ...v: any[]) { return JSON.stringify(s.raw) + JSON.stringify(Array.from(s)) + s.length + s.raw.length; }
      console.log(tag@aBSnb\${1}BStc@);`));
    expect(o.trim()).toBe(source('["aBSBSnb","BSBStc"]["aBSnb","BStc"]22'));
  }, 120000);

  it("keep an escape as written in raw, so that it is longer than its character", async () => {
    const o = await compileAndRun(source(`
      function tag(s: TemplateStringsArray) { return s.raw[0].length + ":" + s[0].length; }
      console.log(tag@BSu0041@);`));
    expect(o.trim()).toBe("6:1");
  }, 120000);

  it("work for a tag that is a method and for a template without substitutions", async () => {
    const o = await compileAndRun(source(`
      const o = { tag(s: TemplateStringsArray) { return s.raw.join("|"); } };
      console.log(o.tag@plain text@, o.tag@a\${1}b\${2}c@);`));
    expect(o.trim()).toBe("plain text a|b|c");
  }, 120000);

  it("are what String.raw reads", async () => {
    const o = await compileAndRun(source(`console.log(String.raw@C:BStempBSnew\${1}x@);`));
    expect(o.trim()).toBe(source('C:BStempBSnew1x'));
  }, 120000);

  it("are frozen", async () => {
    const o = await compileAndRun(source(`
      function tag(s: TemplateStringsArray) { return Object.isFrozen(s) + " " + Object.isFrozen(s.raw) + " " + Object.keys(s).join(","); }
      console.log(tag@a\${1}b@);`));
    expect(o.trim()).toBe("true true 0,1");
  }, 120000);
});
