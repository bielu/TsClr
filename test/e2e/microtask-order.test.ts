import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// Microtasks run in the order they were queued, whichever way they were queued: then, catch, finally, await, queueMicrotask,
// a promise resolved with a promise or with a thenable. The order is the one Node prints. Only with async functions lowered,
// as LangChain is compiled: otherwise an await waits where it is (seen, not fixed).
describe("microtask order", () => {
  it("is the order of Node for promise reactions, await and queueMicrotask (lowered async)", async () => {
    const out = await compileAndRun(String.raw`
      var out = [];
      var resolveLater;
      var later = new Promise(function (r) { resolveLater = r; });
      later.then(function (v) { out.push("later1 " + v); });
      Promise.resolve(1).then(function () { out.push("a1"); return Promise.resolve("x"); }).then(function (v) { out.push("a2 " + v); });
      queueMicrotask(function () { out.push("q1"); resolveLater("L"); });
      (async function () { out.push("f0"); await Promise.resolve(); out.push("f1"); await later; out.push("f2"); })();
      Promise.reject(new Error("e")).catch(function () { out.push("c1"); }).finally(function () { out.push("fin"); });
      later.then(function (v) { out.push("later2 " + v); });
      var thenable = { then: function (r) { out.push("thenable"); r("t"); } };
      Promise.resolve(thenable).then(function (v) { out.push("t " + v); });
      setTimeout(function () { out.push("timeout"); console.log(out.join(",")); }, 0);
      out.push("sync");
    `, "main.ts", {}, { lowerAsync: true });
    expect(out.replace(/\r/g, "").trim()).toBe("f0,sync,a1,q1,f1,c1,thenable,later1 L,later2 L,f2,fin,t t,a2 x,timeout");
  }, 120000);

  it("is the order of Node for a promise resolved with another promise (lowered async)", async () => {
    const out = await compileAndRun(String.raw`
      var out = [];
      var resolveP, rejectQ;
      var p = new Promise(function (r) { resolveP = r; });
      var q = new Promise(function (_, j) { rejectQ = j; });
      new Promise(function (r) { r(p); }).then(function (v) { out.push("follow p " + v); });
      new Promise(function (r) { r(q); }).then(null, function (e) { out.push("follow q " + e); });
      new Promise(function (r) { r(Promise.resolve("now")); }).then(function (v) { out.push("follow settled " + v); });
      class Sub extends Promise { then(a, b) { out.push("sub then"); return super.then(a, b); } }
      new Promise(function (r) { r(Sub.resolve("s")); }).then(function (v) { out.push("follow sub " + v); });
      (async function () { return p; })().then(function (v) { out.push("async returns p " + v); });
      Promise.resolve().then(function () { out.push("m1"); resolveP("P"); rejectQ("Q"); }).then(function () { out.push("m2"); }).then(function () { out.push("m3"); }).then(function () { out.push("m4"); }).then(function () { out.push("m5"); });
      setTimeout(function () { console.log(out.join(",")); }, 0);
    `, "main.ts", {}, { lowerAsync: true });
    expect(out.replace(/\r/g, "").trim()).toBe("sub then,m1,m2,follow settled now,follow sub s,follow p P,async returns p P,follow q Q,m3,m4,m5");
  }, 120000);
});
