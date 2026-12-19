import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// fetch ignored its signal, and most of fs/promises never settled
const source = `
import * as http from "node:http"; import * as fsp from "node:fs/promises";
const server = http.createServer(() => { /* never answers */ });
server.listen(38917, async () => {
  const url = "http://127.0.0.1:38917/";
  try { await fetch(url, { signal: AbortSignal.timeout(60) }); } catch (e: any) { console.log(e.name); }
  const k = new AbortController(); setTimeout(() => k.abort(), 50); try { await fetch(url, { signal: k.signal }); } catch (e: any) { console.log(e.name, e.message); }
  try { await fetch(url, { signal: AbortSignal.abort("x") }); } catch (e: any) { console.log(e); }
  try { await fetch("http://127.0.0.1:1/"); } catch (e: any) { console.log(e instanceof TypeError, e.message); }
  const d = "/tmp/tsclr-fa"; await fsp.mkdir(d, { recursive: true }); await fsp.writeFile(d + "/a", "1"); await fsp.appendFile(d + "/a", "2"); await fsp.rename(d + "/a", d + "/b");
  console.log((await fsp.readdir(d)).join(), await fsp.readFile(d + "/b", "utf8")); await fsp.rm(d, { recursive: true }); await fsp.access(d).catch((e) => console.log("gone", e.code));
  process.exit(0);
});
`;
const expected = `
TimeoutError
AbortError This operation was aborted
x
true fetch failed
b 12
gone ENOENT
`.trim();

describe("work outside the script's thread", () => {
  for (const options of [undefined, { lowerAsync: true }]) {
    it(`settles its promise, and fetch follows its signal${options ? " (lowered async)" : ""}`, async () => {
      expect((await compileAndRun(source, "main.ts", {}, options)).trim()).toBe(expected);
    }, 120000);
  }
});
