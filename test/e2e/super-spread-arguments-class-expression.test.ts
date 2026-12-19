import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// `super(...arguments)` in a constructor whose parent is a class expression: LangChain's BaseTracer passes its fields on
// this way, and lost them, so a tracer that asked to be awaited (_awaitHandler) was not.
const source = `
var Root = class { tag = "root"; };
var Base = class extends Root {
  awaited = false;
  seen: any;
  constructor(input?: any) { super(); this.seen = input; if (input) { this.awaited = input.raise || (input._await ?? this.awaited); } }
};
var Mid = class extends Base {
  map = new Map();
  constructor(_fields?: any) { super(...arguments); }
};
var Leaf = class extends Mid {
  name = "leaf"; id: any;
  constructor({ id }: any = {}) { super({ _await: true }); this.id = id; }
};
class DBase { awaited = false; constructor(input?: any) { if (input) this.awaited = input._await; } }
class DMid extends DBase { constructor(_fields?: any) { super(...arguments); } }
class DLeaf extends DMid { constructor() { super({ _await: true }); } }
var Many = class { args: any[]; constructor(...args: any[]) { this.args = args; } };
var Pass = class extends Many { constructor(a?: any) { super(...arguments); } };
const out: any[] = [];
out.push("base", new Base({ _await: true }).awaited);
out.push("mid", new Mid({ _await: true }).awaited);
out.push("leaf", new Leaf().awaited, new Leaf({ id: 7 }).id);
out.push("decl", new DMid({ _await: true }).awaited, new DLeaf().awaited);
out.push("many", new Pass(1, 2, 3).args.join(","), new Pass().args.length);
console.log(out.join(" "));
`;
const expected = "base true mid true leaf true 7 decl true true many 1,2,3 0";

describe("super(...arguments) in a constructor", () => {
  it("native", async () => {
    expect((await compileAndRun(source, "main.ts")).trim()).toBe(expected);
  }, 120000);
  it("product path", async () => {
    expect((await compileAndRun(source, "main.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
