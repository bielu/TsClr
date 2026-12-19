import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// its options were ignored, and an event's target was not set
const source = `
const t = new EventTarget(); let n = 0; const f = () => n++;
t.addEventListener("x", f, { once: true }); t.dispatchEvent(new Event("x")); t.dispatchEvent(new Event("x")); console.log(n);
t.addEventListener("y", { handleEvent(e: any) { console.log("object", e.type); } } as any); t.dispatchEvent(new Event("y"));
t.addEventListener("z", (e: any) => { console.log(e.detail, e.target === t, e instanceof Event, e instanceof CustomEvent); e.preventDefault(); e.stopImmediatePropagation(); }); t.addEventListener("z", () => console.log("not reached"));
console.log(t.dispatchEvent(new CustomEvent("z", { detail: 5, cancelable: true })));
const c = new AbortController(); t.addEventListener("w", () => console.log("w"), { signal: c.signal }); t.dispatchEvent(new Event("w")); c.abort("why"); t.dispatchEvent(new Event("w")); console.log(c.signal.reason);
`;
const expected = `
1
object y
5 true true true
false
w
why
`.trim();

describe("EventTarget", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`handles once, signal, handler objects and stopped events${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
