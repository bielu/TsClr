import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
function run() {
  const ws = new WeakSet<object>(); const a = {}; const b = {};
  ws.add(a);
  const wm = new WeakMap<object, number>(); wm.set(a, 1);
  const out = [ws.has(a), ws.has(b), ws.delete(a), ws.has(a), wm.get(a), wm.has(b), wm.delete(a), wm.has(a)];
  // many objects: hash codes collide, identity does not
  const many: object[] = []; const set = new WeakSet<object>(); const map = new WeakMap<object, number>();
  for (let i = 0; i < 20000; i++) { const o = {}; many.push(o); if (i % 2 === 0) { set.add(o); map.set(o, i); } }
  let wrongSet = 0, wrongMap = 0;
  for (let i = 0; i < many.length; i++) { if (set.has(many[i]) !== (i % 2 === 0)) wrongSet++; if ((map.get(many[i]) === undefined) === (i % 2 === 0)) wrongMap++; }
  console.log(out.join(",") + "|" + wrongSet + "|" + wrongMap);
}
run();`;
const expected = "true,false,true,false,1,false,true,false|0|0";

describe("WeakSet and WeakMap compare objects by identity", () => {
  it("native", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
