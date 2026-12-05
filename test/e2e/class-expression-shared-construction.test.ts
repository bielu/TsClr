import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("a subclass of a class expression", () => {
  it("is the instance its parent's constructor sees", async () => {
    const lib = `
      function keep(o) { o.holder = { owner: o }; }
      var Base = class { constructor() { keep(this); this.name = this.kind(); } kind() { return "base"; } };
      export { Base };
    `;
    const out = await compileAndRun(`
      import { Base } from "./lib.mjs";
      class Sub extends Base { kind() { return "sub"; } }
      const Local = class { constructor() { keep(this); } };
      function keep(o) { o.holder = { owner: o }; }
      class FromLocal extends Local {}
      const x = new Sub(), y = new Base(), z = new FromLocal();
      console.log(x.holder.owner === x, x.name, y.holder.owner === y, y.name, z.holder.owner === z);
    `, "main.mjs", { "lib.mjs": lib });
    expect(out.trim()).toBe("true sub true base true");
  }, 120000);
});
