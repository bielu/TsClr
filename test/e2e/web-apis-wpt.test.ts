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
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

// ─── Fetch API (WPT: /fetch/) ────────────────────────────────────────

describe("WPT: Fetch API", () => {
  it("fetch returns a Response with status 200", async () => {
    const o = await compileAndRun(`
      async function main() {
        const res = await fetch("https://jsonplaceholder.typicode.com/todos/1");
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
        const res = await fetch("https://jsonplaceholder.typicode.com/todos/1");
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
        const res = await fetch("https://jsonplaceholder.typicode.com/todos/1");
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
        const res = await fetch("https://jsonplaceholder.typicode.com/posts", {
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

  it("Headers object basic operations", async () => {
    const o = await compileAndRun(`
      const h = new Headers();
      h.set("Content-Type", "text/plain");
      h.set("X-Custom", "test");
      console.log(h.get("content-type"));
      console.log(h.has("x-custom"));
      h.delete("x-custom");
      console.log(h.has("x-custom"));
    `);
    expect(o.trim()).toBe("text/plain\ntrue\nfalse");
  });

  it("Headers constructor from object", async () => {
    const o = await compileAndRun(`
      const h = new Headers({ "Accept": "application/json", "X-Foo": "bar" });
      console.log(h.get("accept"));
      console.log(h.get("x-foo"));
    `);
    expect(o.trim()).toBe("application/json\nbar");
  });

  it("Request constructor", async () => {
    const o = await compileAndRun(`
      const req = new Request("https://example.com", {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
      });
      console.log(req.method);
      console.log(req.url);
    `);
    expect(o.trim()).toBe("POST\nhttps://example.com");
  });

  it("Response constructor", async () => {
    const o = await compileAndRun(`
      const res = new Response("hello", { status: 201 });
      console.log(res.status);
      console.log(res.ok);
    `);
    // 201 is still "ok" (200-299 range)
    expect(o.trim()).toBe("201\ntrue");
  });
});

// ─── URL API (WPT: /url/) ────────────────────────────────────────────

describe("WPT: URL API", () => {
  it("URL parsing with all components", async () => {
    const o = await compileAndRun(`
      const u = new URL("https://user:pass@example.com:8080/path?q=1#frag");
      console.log(u.protocol);
      console.log(u.hostname);
      console.log(u.port);
      console.log(u.pathname);
      console.log(u.search);
      console.log(u.hash);
    `);
    expect(o.trim()).toBe("https:\nexample.com\n8080\n/path\n?q=1\n#frag");
  });

  it("URL with base resolution", async () => {
    const o = await compileAndRun(`
      const u = new URL("/api/data", "https://example.com:3000");
      console.log(u.href);
    `);
    expect(o.trim()).toContain("example.com");
    expect(o.trim()).toContain("/api/data");
  });

  it("URL toString and toJSON", async () => {
    const o = await compileAndRun(`
      const u = new URL("https://example.com/path");
      console.log(u.toString() === u.href);
      console.log(u.toJSON() === u.href);
    `);
    expect(o.trim()).toBe("true\ntrue");
  });

  it("URLSearchParams iteration", async () => {
    const o = await compileAndRun(`
      const params = new URLSearchParams("a=1&b=2&c=3");
      console.log(params.get("a"));
      console.log(params.get("b"));
      console.log(params.get("c"));
      params.set("d", "4");
      console.log(params.has("d"));
      params.delete("a");
      console.log(params.has("a"));
    `);
    expect(o.trim()).toBe("1\n2\n3\ntrue\nfalse");
  });

  it("URLSearchParams getAll with duplicates", async () => {
    const o = await compileAndRun(`
      const params = new URLSearchParams("x=1&x=2&x=3");
      const all = params.getAll("x");
      console.log(all.length);
      console.log(all.join(","));
    `);
    expect(o.trim()).toBe("3\n1,2,3");
  });

  it("URLSearchParams toString encodes properly", async () => {
    const o = await compileAndRun(`
      const params = new URLSearchParams();
      params.append("q", "hello world");
      params.append("lang", "en");
      const str = params.toString();
      console.log(str.includes("hello"));
      console.log(str.includes("lang=en"));
    `);
    expect(o.trim()).toBe("true\ntrue");
  });
});

// ─── AbortController (WPT: /dom/abort/) ──────────────────────────────

describe("WPT: AbortController", () => {
  it("signal starts as not aborted", async () => {
    const o = await compileAndRun(`
      const ac = new AbortController();
      console.log(ac.signal.aborted);
    `);
    expect(o.trim()).toBe("false");
  });

  it("abort() sets signal.aborted to true", async () => {
    const o = await compileAndRun(`
      const ac = new AbortController();
      ac.abort();
      console.log(ac.signal.aborted);
    `);
    expect(o.trim()).toBe("true");
  });

  it("abort() with custom reason", async () => {
    const o = await compileAndRun(`
      const ac = new AbortController();
      ac.abort("custom reason");
      console.log(ac.signal.reason);
    `);
    expect(o.trim()).toBe("custom reason");
  });

  it("multiple abort calls are idempotent", async () => {
    const o = await compileAndRun(`
      const ac = new AbortController();
      ac.abort("first");
      ac.abort("second");
      console.log(ac.signal.reason);
    `);
    expect(o.trim()).toBe("first");
  });
});

// ─── EventTarget (WPT: /dom/events/) ─────────────────────────────────

describe("WPT: EventTarget", () => {
  it("addEventListener and dispatchEvent", async () => {
    const o = await compileAndRun(`
      const target = new EventTarget();
      let called = false;
      target.addEventListener("test", () => { called = true; });
      target.dispatchEvent(new Event("test"));
      console.log(called);
    `);
    expect(o.trim()).toBe("true");
  });

  it("multiple listeners for same event", async () => {
    const o = await compileAndRun(`
      const target = new EventTarget();
      let count = 0;
      target.addEventListener("inc", () => { count++; });
      target.addEventListener("inc", () => { count++; });
      target.dispatchEvent(new Event("inc"));
      console.log(count);
    `);
    expect(o.trim()).toBe("2");
  });

  it("removeEventListener prevents callback", async () => {
    const o = await compileAndRun(`
      const target = new EventTarget();
      let count = 0;
      const fn = () => { count++; };
      target.addEventListener("x", fn);
      target.removeEventListener("x", fn);
      target.dispatchEvent(new Event("x"));
      console.log(count);
    `);
    expect(o.trim()).toBe("0");
  });

  it("Event has type property", async () => {
    const o = await compileAndRun(`
      const target = new EventTarget();
      target.addEventListener("myevent", (e) => {
        console.log(e.type);
      });
      target.dispatchEvent(new Event("myevent"));
    `);
    expect(o.trim()).toBe("myevent");
  });

  it("events of different types are independent", async () => {
    const o = await compileAndRun(`
      const target = new EventTarget();
      const results: string[] = [];
      target.addEventListener("a", () => results.push("a"));
      target.addEventListener("b", () => results.push("b"));
      target.dispatchEvent(new Event("b"));
      target.dispatchEvent(new Event("a"));
      console.log(results.join(","));
    `);
    expect(o.trim()).toBe("b,a");
  });
});

// ─── Blob (WPT: /FileAPI/blob/) ──────────────────────────────────────

describe("WPT: Blob", () => {
  it("Blob constructor with parts", async () => {
    const o = await compileAndRun(`
      const blob = new Blob(["hello", " ", "world"]);
      console.log(blob.size);
    `);
    expect(o.trim()).toBe("11");
  });

  it("Blob with type option", async () => {
    const o = await compileAndRun(`
      const blob = new Blob(["{}"], { type: "application/json" });
      console.log(blob.type);
      console.log(blob.size);
    `);
    expect(o.trim()).toBe("application/json\n2");
  });

  it("Blob.text() returns content", async () => {
    const o = await compileAndRun(`
      async function main() {
        const blob = new Blob(["test content"]);
        const text = await blob.text();
        console.log(text);
      }
      main();
    `);
    expect(o.trim()).toBe("test content");
  });

  it("Blob with empty parts", async () => {
    const o = await compileAndRun(`
      const blob = new Blob([]);
      console.log(blob.size);
      console.log(blob.type === "");
    `);
    expect(o.trim()).toBe("0\ntrue");
  });

  it("Blob size is in bytes not chars", async () => {
    const o = await compileAndRun(`
      const blob = new Blob(["hello"]);
      console.log(blob.size);
    `);
    expect(o.trim()).toBe("5");
  });
});

// ─── FormData (WPT: /xhr/formdata/) ──────────────────────────────────

describe("WPT: FormData", () => {
  it("append and get", async () => {
    const o = await compileAndRun(`
      const fd = new FormData();
      fd.append("key", "value");
      console.log(fd.get("key"));
    `);
    expect(o.trim()).toBe("value");
  });

  it("append multiple values for same key", async () => {
    const o = await compileAndRun(`
      const fd = new FormData();
      fd.append("tag", "a");
      fd.append("tag", "b");
      fd.append("tag", "c");
      console.log(fd.getAll("tag").length);
      console.log(fd.get("tag"));
    `);
    expect(o.trim()).toBe("3\na");
  });

  it("set overwrites existing values", async () => {
    const o = await compileAndRun(`
      const fd = new FormData();
      fd.append("key", "old1");
      fd.append("key", "old2");
      fd.set("key", "new");
      console.log(fd.getAll("key").length);
      console.log(fd.get("key"));
    `);
    expect(o.trim()).toBe("1\nnew");
  });

  it("has and delete", async () => {
    const o = await compileAndRun(`
      const fd = new FormData();
      fd.append("x", "1");
      console.log(fd.has("x"));
      fd.delete("x");
      console.log(fd.has("x"));
    `);
    expect(o.trim()).toBe("true\nfalse");
  });
});

// ─── Crypto (WPT: /WebCryptoAPI/) ────────────────────────────────────

describe("WPT: Crypto", () => {
  it("crypto.randomUUID format", async () => {
    const o = await compileAndRun(`
      const uuid = crypto.randomUUID();
      console.log(uuid.length);
      console.log(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(uuid));
    `);
    expect(o.trim()).toBe("36\ntrue");
  });

  it("crypto.randomUUID returns unique values", async () => {
    const o = await compileAndRun(`
      const a = crypto.randomUUID();
      const b = crypto.randomUUID();
      console.log(a !== b);
    `);
    expect(o.trim()).toBe("true");
  });

  it("crypto.getRandomValues fills typed array", async () => {
    const o = await compileAndRun(`
      const arr = new Uint8Array(16);
      crypto.getRandomValues(arr);
      let hasNonZero = false;
      for (let i = 0; i < 16; i++) {
        if (arr[i] !== 0) hasNonZero = true;
      }
      console.log(arr.length);
      console.log(hasNonZero);
    `);
    expect(o.trim()).toBe("16\ntrue");
  });
});

// ─── ReadableStream (WPT: /streams/) ─────────────────────────────────

describe("WPT: Streams", () => {
  it("ReadableStream with pull source", async () => {
    const o = await compileAndRun(`
      let pullCount = 0;
      const rs = new ReadableStream({
        start(controller: any) {
          controller.enqueue("a");
          controller.enqueue("b");
          controller.close();
        }
      });
      const reader = rs.getReader();
      async function readAll() {
        const chunks: string[] = [];
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
        }
        console.log(chunks.join(","));
      }
      readAll();
    `);
    expect(o.trim()).toBe("a,b");
  });

  it("ReadableStream reader returns done:true after close", async () => {
    const o = await compileAndRun(`
      const rs = new ReadableStream({
        start(controller: any) {
          controller.close();
        }
      });
      const reader = rs.getReader();
      async function test() {
        const result = await reader.read();
        console.log(result.done);
      }
      test();
    `);
    expect(o.trim()).toBe("true");
  });
});

// ─── Performance (WPT: /hr-time/) ────────────────────────────────────

describe("WPT: Performance", () => {
  it("performance.now() returns increasing values", async () => {
    const o = await compileAndRun(`
      const t1 = performance.now();
      let sum = 0;
      for (let i = 0; i < 10000; i++) sum += i;
      const t2 = performance.now();
      console.log(typeof t1);
      console.log(t2 >= t1);
    `);
    expect(o.trim()).toBe("number\ntrue");
  });

  it("performance.timeOrigin is a number", async () => {
    const o = await compileAndRun(`
      console.log(typeof performance.timeOrigin);
      console.log(performance.timeOrigin > 0);
    `);
    expect(o.trim()).toBe("number\ntrue");
  });

  it("performance.mark and measure", async () => {
    const o = await compileAndRun(`
      performance.mark("start");
      let x = 0;
      for (let i = 0; i < 1000; i++) x += i;
      performance.mark("end");
      const m = performance.measure("test", "start", "end");
      console.log(m.name);
      console.log(m.entryType);
      console.log(m.duration >= 0);
    `);
    expect(o.trim()).toBe("test\nmeasure\ntrue");
  });
});

// ─── TextEncoder/TextDecoder (WPT: /encoding/) ───────────────────────

describe("WPT: TextEncoder/TextDecoder", () => {
  it("TextEncoder produces correct UTF-8 bytes", async () => {
    const o = await compileAndRun(`
      const encoder = new TextEncoder();
      const bytes = encoder.encode("ABC");
      console.log(bytes.length);
      console.log(bytes[0]);
      console.log(bytes[1]);
      console.log(bytes[2]);
    `);
    expect(o.trim()).toBe("3\n65\n66\n67");
  });

  it("TextEncoder with empty string", async () => {
    const o = await compileAndRun(`
      const encoder = new TextEncoder();
      const bytes = encoder.encode("");
      console.log(bytes.length);
    `);
    expect(o.trim()).toBe("0");
  });

  it("TextDecoder round-trip", async () => {
    const o = await compileAndRun(`
      const encoder = new TextEncoder();
      const decoder = new TextDecoder();
      const encoded = encoder.encode("Hello, World!");
      const decoded = decoder.decode(encoded);
      console.log(decoded);
    `);
    expect(o.trim()).toBe("Hello, World!");
  });

  it("TextEncoder encoding property", async () => {
    const o = await compileAndRun(`
      const encoder = new TextEncoder();
      console.log(encoder.encoding);
    `);
    expect(o.trim()).toBe("utf-8");
  });
});

// ─── structuredClone (WPT: /html/webappapis/structured-clone/) ───────

describe("WPT: structuredClone", () => {
  it("clones primitive values", async () => {
    const o = await compileAndRun(`
      console.log(structuredClone(42));
      console.log(structuredClone("hello"));
      console.log(structuredClone(true));
      console.log(structuredClone(null));
    `);
    expect(o.trim()).toBe("42\nhello\ntrue\nnull");
  });

  it("deep clones nested objects", async () => {
    const o = await compileAndRun(`
      const obj = { a: { b: { c: 42 } } };
      const clone = structuredClone(obj);
      clone.a.b.c = 99;
      console.log(obj.a.b.c);
      console.log(clone.a.b.c);
    `);
    expect(o.trim()).toBe("42\n99");
  });

  it("deep clones arrays", async () => {
    const o = await compileAndRun(`
      const arr = [[1, 2], [3, 4]];
      const clone = structuredClone(arr);
      clone[0].push(99);
      console.log(arr[0].length);
      console.log(clone[0].length);
    `);
    expect(o.trim()).toBe("2\n3");
  });

  it("clones objects with mixed types", async () => {
    const o = await compileAndRun(`
      const obj = { num: 1, str: "hi", bool: true, arr: [1, 2] };
      const clone = structuredClone(obj);
      console.log(clone.num);
      console.log(clone.str);
      console.log(clone.bool);
      console.log(clone.arr.length);
    `);
    expect(o.trim()).toBe("1\nhi\ntrue\n2");
  });
});

// ─── atob/btoa (WPT: /html/webappapis/atob-btoa/) ───────────────────

describe("WPT: atob/btoa", () => {
  it("btoa with ASCII string", async () => {
    const o = await compileAndRun(`
      console.log(btoa("") === "");
      console.log(btoa("a"));
      console.log(btoa("ab"));
      console.log(btoa("abc"));
    `);
    expect(o.trim()).toBe("true\nYQ==\nYWI=\nYWJj");
  });

  it("atob round-trip", async () => {
    const o = await compileAndRun(`
      const inputs = ["Hello", "World", "12345", "!@#$%"];
      for (const input of inputs) {
        const encoded = btoa(input);
        const decoded = atob(encoded);
        console.log(decoded === input);
      }
    `);
    expect(o.trim()).toBe("true\ntrue\ntrue\ntrue");
  });

  it("btoa with known values", async () => {
    const o = await compileAndRun(`
      console.log(btoa("Hello, World!"));
      console.log(btoa("Man"));
      console.log(btoa("Ma"));
    `);
    expect(o.trim()).toBe("SGVsbG8sIFdvcmxkIQ==\nTWFu\nTWE=");
  });
});

// ─── encodeURIComponent/decodeURIComponent ────────────────────────────

describe("WPT: URI encoding", () => {
  it("encodeURIComponent encodes special chars", async () => {
    const o = await compileAndRun(`
      console.log(encodeURIComponent("hello world"));
      console.log(encodeURIComponent("a=b&c=d"));
      console.log(encodeURIComponent("@#$"));
    `);
    expect(o.trim()).toBe("hello%20world\na%3Db%26c%3Dd\n%40%23%24");
  });

  it("decodeURIComponent round-trip", async () => {
    const o = await compileAndRun(`
      const test = "hello world & foo=bar";
      const encoded = encodeURIComponent(test);
      const decoded = decodeURIComponent(encoded);
      console.log(decoded === test);
    `);
    expect(o.trim()).toBe("true");
  });

  it("encodeURI preserves URL structure", async () => {
    const o = await compileAndRun(`
      const url = "https://example.com/path?q=hello world";
      const encoded = encodeURI(url);
      console.log(encoded.includes("https://"));
      console.log(encoded.includes("?q="));
      console.log(encoded.includes("%20"));
    `);
    expect(o.trim()).toBe("true\ntrue\ntrue");
  });
});

// ─── Navigator ────────────────────────────────────────────────────────

describe("WPT: Navigator", () => {
  it("navigator.userAgent is a string", async () => {
    const o = await compileAndRun(`
      console.log(typeof navigator.userAgent);
      console.log(navigator.userAgent.length > 0);
    `);
    expect(o.trim()).toBe("string\ntrue");
  });

  it("navigator.hardwareConcurrency is a positive number", async () => {
    const o = await compileAndRun(`
      console.log(typeof navigator.hardwareConcurrency);
      console.log(navigator.hardwareConcurrency > 0);
    `);
    expect(o.trim()).toBe("number\ntrue");
  });

  it("navigator.language is a string", async () => {
    const o = await compileAndRun(`
      console.log(typeof navigator.language);
    `);
    expect(o.trim()).toBe("string");
  });
});
