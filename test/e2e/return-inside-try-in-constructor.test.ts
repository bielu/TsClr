import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// A constructor had no place for a return inside a try statement to go to, and used the one of the function compiled
// before it. After an async function that was "Unknown local: $retval", which kept langsmith from compiling.
const source = `
async function before(a) { await null; return a; }
class Tried { x = 1; constructor(v) { try { if (v > 5) return; this.x = v; } finally { this.y = 2; } this.z = 3; } }
class Other { constructor(v) { try { return { v }; } catch { } } }
class Sub extends Tried { constructor(v) { super(v); try { if (v === 1) return; this.s = v; } catch { } } }
function local() { return class { constructor(v) { try { if (v) return; this.n = 1; } finally { this.m = 2; } } }; }
console.log(JSON.stringify([new Tried(6), new Tried(2), new Other(4), new Sub(1), new Sub(7), new (local())(1), new (local())(0)]));
before(3).then((v) => console.log(v));
`;

describe("return inside try in a constructor", () => {
  it("ends the constructor, whatever was compiled before it", async () => {
    expect((await compileAndRun(source, "main.js", {}, { lowerAsync: true })).trim()).toBe(
      '[{"x":1,"y":2},{"x":2,"y":2,"z":3},{"v":4},{"x":1,"y":2,"z":3},{"x":1,"y":2,"s":7},{"m":2},{"n":1,"m":2}]\n3');
  }, 120000);
});
