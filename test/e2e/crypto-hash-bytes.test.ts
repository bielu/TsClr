import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// update() of a hash took only text, read as UTF-8, so bytes above 127 gave another hash. Node takes bytes and encodings too
describe("hashes of bytes", () => {
  it("give what Node gives", async () => {
    const out = await compileAndRun(String.raw`
      import { createHash, createHmac } from "node:crypto";
      const out = [];
      const bytes = new Uint8Array(300); for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37 + 11) & 255;
      for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 300]) out.push(n + " " + createHash("sha1").update(bytes.subarray(0, n)).digest("hex"));
      out.push(createHash("sha1").update(Buffer.from("héllo")).update(new Uint8Array([255, 0, 128])).digest("hex"));
      out.push(createHash("sha256").update("68c3", "hex").update("aGk=", "base64").update("x").digest("base64"));
      out.push(createHash("md5").update(new DataView(bytes.buffer, 3, 10)).digest("hex"));
      out.push(createHmac("sha1", "key").update(bytes.subarray(10, 90)).update("tail").digest("hex"));
      const raw = createHash("sha1").update("abc").digest(); out.push(raw instanceof Uint8Array, raw.length, Array.from(raw.subarray(0, 4)).join());
      console.log(out.join("\n"));
    `);
    expect(out.replace(/\r/g, "").trim()).toBe(String.raw`
0 da39a3ee5e6b4b0d3255bfef95601890afd80709
1 067d5096f219c64b53bb1c7d5e3754285b565a47
55 c4622048cfef59b72875839ee7ae1cbcf55e7658
56 ddc12942656468475970fa4fa49161f52ed138e4
63 7f8c3fa49f1297bd8b9feb964b6b419987f9f0d1
64 a334b47180c61fd522f99905ec02c36f9e848211
65 dd27d9eb923d39687e10872c3e8133ba2f0a68a1
119 bea949473b1ec34747ce121c3293624b5d9d8f84
120 bf05266acd3ec21592b4d42aaea97fa6f3e51926
300 0d42342d302223ad22cb3506b14f0d3032bce103
92f89a29874c0d77653fb99fa0804aa8a9ff9073
WVJXVa6hA7y9qMw+ufAiGJContAnLMWAS2Fthgt8RlQ=
267cb5501533140eaef3fb3d5e351e6a
f75586f1fb25b558f3d85d15a0f7199835e68e70
true
20
169,153,62,54`.trim());
  }, 120000);
});
