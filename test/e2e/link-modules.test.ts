import { describe, it, expect } from "vitest";
import * as path from "path";
import { compileAndRun } from "../helpers/compile-and-run";

describe("export * and export * as", () => {
  it("re-exports every name but default, through a chain", async () => {
    const out = await compileAndRun(`
      import { one, two, group } from "./index";
      import * as all from "./index";
      console.log(one, two(), group.one, Object.keys(all).sort().join());
    `, "main.ts", {
      "leaf.ts": `export const one = 1; export default function nine() { return 9; }`,
      "middle.ts": `export * from "./leaf"; export function two() { return 2; }`,
      "index.ts": `export * from "./middle"; export * as group from "./leaf";`,
    });
    expect(out.trim()).toBe("1 2 1 group,one,two");
  }, 120000);
});

describe("imports resolved by the caller", () => {
  it("binds bare specifiers to modules of the same assembly", async () => {
    // Two versions of one package: the same specifier means a different file per importer
    const out = await compileAndRun(`
      import twice, { version } from "pkg";
      import { inner } from "other";
      import * as sub from "pkg/sub";
      console.log(twice(2), version, inner, sub.name);
    `, "main.ts", {
      "node_modules/pkg/index.ts": `export const version = "2"; export default function twice(n: number) { return n * 2; }`,
      "node_modules/pkg/sub.ts": `export const name = "sub";`,
      "node_modules/other/node_modules/pkg/index.ts": `export const version = "1";`,
      "node_modules/other/index.ts": `import { version } from "pkg"; export const inner = version;`,
    }, {
      resolveImport: (specifier: string, importer: string) => {
        const root = importer.slice(0, importer.search(/[\\/](node_modules|main\.ts)/));
        const nested = importer.includes(path.join("other", "index.ts"));
        const files: Record<string, string> = {
          pkg: nested ? "node_modules/other/node_modules/pkg/index.ts" : "node_modules/pkg/index.ts",
          "pkg/sub": "node_modules/pkg/sub.ts",
          other: "node_modules/other/index.ts",
        };
        return files[specifier] && path.join(root, files[specifier]);
      },
    });
    expect(out.trim()).toBe("4 2 1 sub");
  }, 120000);
});
