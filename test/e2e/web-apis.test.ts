/**
 * Tests for TsClr.WebApis — server-side Web Platform APIs.
 *
 * NOTE: These APIs require the WebApisBindingProvider plugin to be registered.
 * Since our test helper doesn't register plugins, we test the APIs that are
 * already available in the base runtime (URL-like patterns via global objects)
 * and the ones we can test without fetch (which needs network).
 *
 * For fetch/Request/Response we'd need the plugin wired into the compiled
 * output — that's a future integration test.
 */
import { describe, it, expect } from "vitest";
import { compileAndRun } from "../helpers/compile-and-run";

describe("Web APIs: atob / btoa", () => {
  it("btoa encodes to base64", async () => {
    const o = await compileAndRun(`console.log(btoa("Hello, World!"));`);
    expect(o.trim()).toBe("SGVsbG8sIFdvcmxkIQ==");
  });

  it("atob decodes from base64", async () => {
    const o = await compileAndRun(`console.log(atob("SGVsbG8sIFdvcmxkIQ=="));`);
    expect(o.trim()).toBe("Hello, World!");
  });

  it("round-trip", async () => {
    const o = await compileAndRun(`
      const original = "TypeScript on .NET!";
      const encoded = btoa(original);
      const decoded = atob(encoded);
      console.log(decoded);
    `);
    expect(o.trim()).toBe("TypeScript on .NET!");
  });
});

describe("Web APIs: TextEncoder / TextDecoder", () => {
  it("TextEncoder encodes string to bytes", async () => {
    const o = await compileAndRun(`
      const encoder = new TextEncoder();
      const bytes = encoder.encode("hi");
      console.log(bytes.length);
      console.log(bytes[0]);
      console.log(bytes[1]);
    `);
    expect(o.trim()).toBe("2\n104\n105");
  });

  it("TextDecoder decodes bytes to string", async () => {
    const o = await compileAndRun(`
      const encoder = new TextEncoder();
      const decoder = new TextDecoder();
      const bytes = encoder.encode("hello");
      const text = decoder.decode(bytes);
      console.log(text);
    `);
    expect(o.trim()).toBe("hello");
  });
});

describe("Web APIs: structuredClone", () => {
  it("deep clones an object", async () => {
    const o = await compileAndRun(`
      const original = { a: 1, b: { c: 2 } };
      const cloned = structuredClone(original);
      cloned.b.c = 99;
      console.log(original.b.c);
      console.log(cloned.b.c);
    `);
    expect(o.trim()).toBe("2\n99");
  });

  it("deep clones an array", async () => {
    const o = await compileAndRun(`
      const original = [1, [2, 3]];
      const cloned = structuredClone(original);
      cloned[1].push(4);
      console.log(original[1].length);
      console.log(cloned[1].length);
    `);
    expect(o.trim()).toBe("2\n3");
  });
});

describe("Web APIs: crypto", () => {
  it("crypto.randomUUID returns a UUID", async () => {
    const o = await compileAndRun(`
      const uuid = crypto.randomUUID();
      console.log(uuid.length);
      console.log(uuid.includes("-"));
    `);
    expect(o.trim()).toBe("36\ntrue");
  });
});

describe("Web APIs: URL / URLSearchParams", () => {
  it("URL parses components", async () => {
    const o = await compileAndRun(`
      const url = new URL("https://example.com:8080/path?q=hello#section");
      console.log(url.protocol);
      console.log(url.hostname);
      console.log(url.port);
      console.log(url.pathname);
      console.log(url.hash);
    `);
    expect(o.trim()).toBe("https:\nexample.com\n8080\n/path\n#section");
  });

  it("URLSearchParams manipulates query params", async () => {
    const o = await compileAndRun(`
      const params = new URLSearchParams("a=1&b=2&a=3");
      console.log(params.get("a"));
      console.log(params.getAll("a").join(","));
      console.log(params.has("b"));
      params.set("c", "4");
      console.log(params.toString());
    `);
    // get returns first value, getAll returns all
    expect(o.trim()).toContain("1");
    expect(o.trim()).toContain("true");
  });
});

describe("Web APIs: AbortController", () => {
  it("AbortController creates a signal", async () => {
    const o = await compileAndRun(`
      const controller = new AbortController();
      console.log(controller.signal.aborted);
      controller.abort("cancelled");
      console.log(controller.signal.aborted);
      console.log(controller.signal.reason);
    `);
    expect(o.trim()).toBe("false\ntrue\ncancelled");
  });
});

describe("Web APIs: EventTarget / Event", () => {
  it("EventTarget dispatches events", async () => {
    const o = await compileAndRun(`
      const target = new EventTarget();
      target.addEventListener("greet", (e) => {
        console.log("event: " + e.type);
      });
      target.dispatchEvent(new Event("greet"));
    `);
    expect(o.trim()).toBe("event: greet");
  });

  it("removeEventListener works", async () => {
    const o = await compileAndRun(`
      const target = new EventTarget();
      const handler = () => console.log("should not print");
      target.addEventListener("test", handler);
      target.removeEventListener("test", handler);
      target.dispatchEvent(new Event("test"));
      console.log("done");
    `);
    expect(o.trim()).toBe("done");
  });
});

describe("Web APIs: Blob", () => {
  it("Blob has size and type", async () => {
    const o = await compileAndRun(`
      const blob = new Blob(["hello ", "world"], { type: "text/plain" });
      console.log(blob.size);
      console.log(blob.type);
    `);
    expect(o.trim()).toBe("11\ntext/plain");
  });

  it("Blob.text() returns content", async () => {
    const o = await compileAndRun(`
      async function main() {
        const blob = new Blob(["hello"]);
        const text = await blob.text();
        console.log(text);
      }
      main();
    `);
    expect(o.trim()).toBe("hello");
  });
});

describe("Web APIs: FormData", () => {
  it("FormData basic operations", async () => {
    const o = await compileAndRun(`
      const fd = new FormData();
      fd.append("name", "Alice");
      fd.append("age", "30");
      fd.append("name", "Bob");
      console.log(fd.get("name"));
      console.log(fd.getAll("name").length);
      console.log(fd.has("age"));
      fd.delete("age");
      console.log(fd.has("age"));
    `);
    expect(o.trim()).toBe("Alice\n2\ntrue\nfalse");
  });
});

describe("Web APIs: ReadableStream", () => {
  it("ReadableStream with controller", async () => {
    const o = await compileAndRun(`
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue("chunk1");
          controller.enqueue("chunk2");
          controller.close();
        }
      });
      const reader = stream.getReader();
      async function readAll() {
        const parts: string[] = [];
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          parts.push(value);
        }
        console.log(parts.join(","));
      }
      readAll();
    `);
    expect(o.trim()).toBe("chunk1,chunk2");
  });
});

describe("Web APIs: performance", () => {
  it("performance.now() returns a number", async () => {
    const o = await compileAndRun(`
      const t1 = performance.now();
      let sum = 0;
      for (let i = 0; i < 1000; i++) sum += i;
      const t2 = performance.now();
      console.log(t2 >= t1);
      console.log(typeof t1);
    `);
    expect(o.trim()).toBe("true\nnumber");
  });

  it("performance.mark and measure", async () => {
    const o = await compileAndRun(`
      performance.mark("start");
      let x = 0;
      for (let i = 0; i < 100; i++) x += i;
      performance.mark("end");
      const measure = performance.measure("test", "start", "end");
      console.log(measure.name);
      console.log(measure.duration >= 0);
    `);
    expect(o.trim()).toBe("test\ntrue");
  });
});

describe("Web APIs: navigator", () => {
  it("navigator has expected properties", async () => {
    const o = await compileAndRun(`
      console.log(typeof navigator.userAgent);
      console.log(typeof navigator.language);
      console.log(typeof navigator.hardwareConcurrency);
    `);
    expect(o.trim()).toBe("string\nstring\nnumber");
  });
});

describe("Web APIs: encoding globals", () => {
  it("encodeURIComponent / decodeURIComponent", async () => {
    const o = await compileAndRun(`
      const encoded = encodeURIComponent("hello world&foo=bar");
      console.log(encoded);
      console.log(decodeURIComponent(encoded));
    `);
    expect(o.trim()).toBe("hello%20world%26foo%3Dbar\nhello world&foo=bar");
  });
});
