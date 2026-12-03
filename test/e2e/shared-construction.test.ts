import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const lines = (out: string) => out.trim().split("\n");

describe("a parent constructor initialises the subclass instance", () => {
  it("within a module", async () => {
    const out = await compileAndRun(`
      class Base {
        kind: string; self: Base; handler: () => string; tag = this.name();
        constructor() { this.self = this; this.handler = () => this.name(); this.kind = this.name(); }
        name(): string { return "base"; }
        get upper(): string { return this.name().toUpperCase(); }
      }
      class Middle extends Base {}
      class Child extends Middle {
        extra = 1; seen: string;
        constructor() { super(); this.seen = this.name(); }
        name() { return "child"; }
        hello() { return super.name() + "+" + this.name(); }
      }
      const c = new Child();
      console.log(c.kind, c.tag, c.seen, c.self === c, c.handler(), c.extra, c.upper, c.hello());
      console.log(c instanceof Child, c instanceof Base, Object.keys(c).sort().join());
      class Returns { constructor() { return { custom: "object" } as any; } }
      class Wraps extends Returns {}
      console.log((new Wraps() as any).custom);
    `);
    expect(lines(out)).toEqual([
      "child child child true child 1 CHILD base+child",
      "true true extra,handler,kind,seen,self,tag",
      "object",
    ]);
  }, 120000);

  it("across modules, from a local class, and leaves built-in parents working", async () => {
    const out = await compileAndRun(`
      import { Base } from "./base";
      class Child extends Base { name() { return "child"; } }
      function make() { class Local extends Base { name() { return "local"; } } return new Local(); }
      const c = new Child("x"), l = make();
      console.log(c.kind, c.id, c.self === c, l.kind, l.id);
      class Failure extends Error { code = 7; }
      class Deeper extends Failure {}
      class Events extends EventTarget { label = "events"; }
      class Registry extends Map<string, number> { total() { return this.size; } }
      const d = new Deeper("boom"), r = new Registry();
      console.log(d.message, d.code, d instanceof Error, d instanceof Deeper);
      console.log(new Events().label, new Events() instanceof EventTarget, r instanceof Registry);
    `, "main.ts", {
      "base.ts": `
        export class Base {
          kind: string; self: any; id: string;
          constructor(id: string = "none") { this.self = this; this.id = id; this.kind = this.name(); }
          name(): string { return "base"; }
        }
      `,
    });
    expect(lines(out)).toEqual([
      "child x true local none",
      "boom 7 true true",
      "events true true",
    ]);
  }, 120000);
});
