import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

const source = `
class T { constructor(public v: string) {} then(res: any, rej: any) { return Promise.resolve(this.v).then(res, rej); } }
class U { constructor(public v: string) {} then(res: any) { res(this.v); } }
class Twice { then(res: any, rej: any) { res("first"); res("second"); rej(new Error("late")); } }
class Throws { then() { throw new Error("boom"); } }
class Rejects { then(_res: any, rej: any) { rej(new Error("no")); } }
const plain = { then(res: any) { res("plain"); } };
async function main() {
  const out: string[] = [];
  out.push(await new T("a") as any, await new U("b") as any, await plain as any, await Promise.resolve(new T("c")) as any);
  out.push(JSON.stringify(await Promise.all([new T("d"), new U("e"), "f"])));
  out.push(await new Promise<string>((res) => res(new U("g") as any)));
  out.push(await new Twice() as any);
  try { await new Throws(); } catch (e: any) { out.push(e.message); }
  try { await new Rejects(); } catch (e: any) { out.push(e.message); }
  out.push(String(await Promise.race([new U("h"), new Promise(() => {})])));
  out.push(JSON.stringify(await Promise.allSettled([new U("i"), new Rejects()])));
  console.log(out.join("|"));
}
main();`;
const expected = 'a|b|plain|c|["d","e","f"]|g|first|boom|no|h|[{"status":"fulfilled","value":"i"},{"status":"rejected","reason":{}}]';

describe("a thenable that is not a promise", () => {
  it("is followed when awaited, resolved with, or given to Promise.all, race and allSettled (native)", async () => {
    expect((await compileAndRun(source)).trim()).toBe(expected);
  }, 120000);
  it("does the same through the product path", async () => {
    expect((await compileAndRun(source, "test.ts", {}, { lowerAsync: true })).trim()).toBe(expected);
  }, 120000);
});
