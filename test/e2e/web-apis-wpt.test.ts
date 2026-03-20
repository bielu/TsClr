/**
 * WPT-style (Web Platform Tests) conformance tests for TsClr WebAPIs.
 *
 * These tests are derived from the WPT test patterns for the WinterTC
 * Minimum Common Web Platform API surface. They verify spec-compliant
 * behavior of our server-side Web API implementations.
 *
 * Reference: https://github.com/web-platform-tests/wpt
 * Reference: https://min-common-api.proposal.wintertc.org/
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";
import * as http from "node:http";

// Local test server to avoid external network dependencies
let testServer: http.Server;
let testPort: number;

beforeAll(async () => {
  testServer = http.createServer((req, res) => {
    if (req.method === "POST") {
      let body = "";
      req.on("data", (chunk: Buffer) => { body += chunk; });
      req.on("end", () => {
        const parsed = JSON.parse(body || "{}");
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ...parsed, id: 101 }));
      });
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ userId: 1, id: 1, title: "test todo", completed: false }));
  });
  await new Promise<void>((resolve) => {
    testServer.listen(0, () => {
      testPort = (testServer.address() as any).port;
      resolve();
    });
  });
});

afterAll(() => {
  testServer?.close();
});

// ─── Fetch API (WPT: /fetch/) ────────────────────────────────────────

describe("WPT: Fetch API", () => {
  it("fetch returns a Response with status 200", async () => {
    const o = await compileAndRun(`
      async function main() {
        const res = await fetch("http://localhost:${testPort}/todos/1");
        console.log(res.ok);
        console.log(res.status);
        console.log(typeof res.statusText);
      }
      main();
    `);
    expect(o.trim()).toBe("true\n200\nstring");
  });

  it("response.json() parses JSON body", async () => {
    const o = await compileAndRun(`
      async function main() {
        const res = await fetch("http://localhost:${testPort}/todos/1");
        const json = await res.json();
        console.log(json.userId);
        console.log(json.id);
        console.log(typeof json.title);
        console.log(json.completed !== undefined);
      }
      main();
    `);
    expect(o.trim()).toBe("1\n1\nstring\ntrue");
  });

  it("response.text() returns string body", async () => {
    const o = await compileAndRun(`
      async function main() {
        const res = await fetch("http://localhost:${testPort}/todos/1");
        const text = await res.text();
        console.log(typeof text);
        console.log(text.includes("userId"));
      }
      main();
    `);
    expect(o.trim()).toBe("string\ntrue");
  });

  it("fetch with POST method", async () => {
    const o = await compileAndRun(`
      async function main() {
        const res = await fetch("http://localhost:${testPort}/posts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: "foo", body: "bar", userId: 1 }),
        });
        console.log(res.status);
        const json = await res.json();
        console.log(json.id !== undefined);
      }
      main();
    `);
    expect(o.trim()).toBe("201\ntrue");
  });
});
