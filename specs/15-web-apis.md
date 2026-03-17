# 15 — Server-Side Web APIs (`TsClr.WebApis`)

---

## 1. Overview

`TsClr.WebApis` provides the subset of browser Web APIs that are universally
expected in modern JavaScript runtimes — including Node.js 18+, Deno, Bun, and
Cloudflare Workers. These APIs are defined by the WinterTC (formerly WinterCG)
"Minimum Common Web Platform API" specification.

This is a separate project from `TsClr.Node` because these APIs are **not**
Node.js-specific — they're the shared web platform surface that all modern JS
runtimes agree on.

## 2. API Surface

### 2.1 ESSENTIAL — Used by virtually all server-side JS

| API | .NET Backing | Notes |
|-----|-------------|-------|
| **`fetch()`** | `HttpClient` | Global function. Request/Response/Headers objects. |
| **`URL` / `URLSearchParams`** | `System.Uri` / custom | Global constructors. Used everywhere. |
| **`AbortController` / `AbortSignal`** | `CancellationTokenSource` | For cancelling fetch/timers. |
| **`TextEncoder` / `TextDecoder`** | `System.Text.Encoding` | Already in runtime — re-export as global. |
| **`structuredClone()`** | Deep clone | Already in runtime — re-export. |
| **`crypto`** (Web Crypto) | `System.Security.Cryptography` | `crypto.subtle` + `crypto.getRandomValues()`. |
| **`console`** | Already in runtime | Re-export for completeness. |
| **`setTimeout` / `setInterval`** | Already in runtime | Re-export for completeness. |
| **`queueMicrotask`** | Already in runtime | Re-export for completeness. |

### 2.2 COMMON — Used by many libraries and frameworks

| API | .NET Backing | Notes |
|-----|-------------|-------|
| **`Request`** | Custom class | Part of Fetch API. Represents an HTTP request. |
| **`Response`** | Custom class | Part of Fetch API. Represents an HTTP response. |
| **`Headers`** | `Dictionary<string, string>` | Part of Fetch API. HTTP headers map. |
| **`ReadableStream`** | `System.IO.Stream` / `PipeReader` | WHATWG Streams API (read side). |
| **`WritableStream`** | `System.IO.Stream` / `PipeWriter` | WHATWG Streams API (write side). |
| **`TransformStream`** | `System.IO.Pipelines` | Duplex transform pipe. |
| **`Blob`** | `byte[]` | Binary data container. |
| **`File`** | `byte[]` + metadata | Extends Blob with name/lastModified. |
| **`FormData`** | `Dictionary<string, JSValue>` | Multipart form data. |
| **`EventTarget` / `Event`** | Custom | Base for custom events. addEventListener/removeEventListener/dispatchEvent. |
| **`XMLHttpRequest`** | `HttpClient` (sync) | Legacy but still used by many libraries. |

### 2.3 USEFUL — Nice for compatibility

| API | .NET Backing | Notes |
|-----|-------------|-------|
| **`navigator`** | Stub object | `navigator.userAgent`, `navigator.language`. |
| **`performance`** | `Stopwatch` | `performance.now()`, `performance.mark()`, `performance.measure()`. |
| **`atob()` / `btoa()`** | `Convert.FromBase64String` | Base64 encode/decode. |
| **`CompressionStream` / `DecompressionStream`** | `System.IO.Compression` | gzip/deflate/brotli. |
| **`SubtleCrypto`** | `System.Security.Cryptography` | `digest`, `encrypt`, `decrypt`, `sign`, `verify`, `generateKey`, `importKey`. |

### 2.4 NOT INCLUDED (Browser-only)

- `window`, `document`, `DOM`, `Canvas`, `WebGL`, `WebRTC`, `WebSocket` client,
  `ServiceWorker`, `localStorage`, `sessionStorage`, `IndexedDB`, `Notification`,
  `Geolocation`, `MediaDevices`, `AudioContext`, `IntersectionObserver`,
  `MutationObserver`, `ResizeObserver`.

---

## 3. Architecture

```
TsClr.WebApis/
├── WebApisBindingProvider.cs     — IBootstrapPlugin, registers all Web APIs
├── Apis/
│   ├── FetchApi.cs               — fetch(), Request, Response, Headers
│   ├── UrlApi.cs                 — URL, URLSearchParams (global constructors)
│   ├── AbortApi.cs               — AbortController, AbortSignal
│   ├── StreamsApi.cs             — ReadableStream, WritableStream, TransformStream
│   ├── CryptoApi.cs              — crypto.subtle, crypto.getRandomValues
│   ├── BlobApi.cs                — Blob, File
│   ├── FormDataApi.cs            — FormData
│   ├── EventTargetApi.cs         — EventTarget, Event, CustomEvent
│   ├── XhrApi.cs                 — XMLHttpRequest
│   ├── CompressionApi.cs         — CompressionStream, DecompressionStream
│   └── PerformanceApi.cs         — performance.now/mark/measure
└── Globals/
    ├── NavigatorGlobal.cs        — navigator stub
    └── EncodingGlobals.cs        — atob, btoa
```

### 3.1 Plugin Registration

```csharp
public class WebApisBindingProvider : IBootstrapPlugin
{
    public void OnRealmCreated(Realm realm, Bootstrapper bootstrapper)
    {
        // Install global constructors
        FetchApi.Install(realm);     // fetch, Request, Response, Headers
        UrlApi.Install(realm);       // URL, URLSearchParams
        AbortApi.Install(realm);     // AbortController, AbortSignal
        CryptoApi.Install(realm);    // crypto
        StreamsApi.Install(realm);   // ReadableStream, WritableStream
        BlobApi.Install(realm);      // Blob, File
        EventTargetApi.Install(realm); // EventTarget, Event
        // ... etc.
    }
}
```

---

## 4. Fetch API Detail

The most important API. Backed by .NET's `HttpClient`.

### 4.1 `fetch(url, options?)`

```typescript
// Basic GET
const response = await fetch("https://api.example.com/data");
const json = await response.json();

// POST with body
const response = await fetch("https://api.example.com/data", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name: "Alice" }),
  signal: controller.signal,  // AbortController integration
});
```

Implementation:
1. Create `HttpRequestMessage` from URL + options.
2. Map JS `Headers` to .NET `HttpRequestHeaders`.
3. Map `body` (string, Blob, FormData, ReadableStream) to `HttpContent`.
4. Call `HttpClient.SendAsync()` — truly non-blocking via .NET async I/O.
5. Return a `Response` object wrapping `HttpResponseMessage`.
6. `response.json()`, `.text()`, `.arrayBuffer()`, `.blob()` return Promises
   backed by reading the response stream asynchronously.

### 4.2 `Request`

```typescript
const req = new Request("https://example.com", {
  method: "POST",
  headers: new Headers({ "Content-Type": "text/plain" }),
  body: "Hello",
});
```

Properties: `url`, `method`, `headers`, `body`, `bodyUsed`, `signal`, `redirect`, `cache`.
Methods: `clone()`, `json()`, `text()`, `arrayBuffer()`, `blob()`, `formData()`.

### 4.3 `Response`

```typescript
const res = new Response("Hello", { status: 200, headers: { "X-Custom": "value" } });
```

Properties: `ok`, `status`, `statusText`, `headers`, `url`, `redirected`, `type`, `body`, `bodyUsed`.
Methods: `clone()`, `json()`, `text()`, `arrayBuffer()`, `blob()`, `formData()`.
Static: `Response.json(data, init?)`, `Response.redirect(url, status?)`.

### 4.4 `Headers`

```typescript
const h = new Headers({ "Content-Type": "application/json" });
h.set("Authorization", "Bearer token");
h.get("Content-Type");  // "application/json"
h.has("Authorization");  // true
h.delete("Authorization");
h.forEach((value, key) => { ... });
```

Methods: `get`, `set`, `has`, `delete`, `append`, `entries`, `keys`, `values`, `forEach`.

---

## 5. Web Crypto Detail

### 5.1 `crypto.getRandomValues(typedArray)`

Fills a TypedArray with cryptographically secure random values.

### 5.2 `crypto.randomUUID()`

Returns a v4 UUID string.

### 5.3 `crypto.subtle`

The SubtleCrypto interface:

| Method | .NET Backing |
|--------|-------------|
| `digest(algorithm, data)` | `SHA256.HashData()` etc. |
| `encrypt(algorithm, key, data)` | `Aes.Create()` / `RSA` |
| `decrypt(algorithm, key, data)` | Same |
| `sign(algorithm, key, data)` | `HMACSHA256` / `RSA.SignData()` |
| `verify(algorithm, key, signature, data)` | Same |
| `generateKey(algorithm, extractable, keyUsages)` | `Aes.Create()` etc. |
| `importKey(format, keyData, algorithm, extractable, keyUsages)` | Key import |
| `exportKey(format, key)` | Key export |

Algorithms: `SHA-1`, `SHA-256`, `SHA-384`, `SHA-512`, `AES-GCM`, `AES-CBC`,
`AES-CTR`, `HMAC`, `RSA-OAEP`, `RSASSA-PKCS1-v1_5`, `ECDSA`, `ECDH`.

---

## 6. Streams API Detail

### 6.1 `ReadableStream`

```typescript
const stream = new ReadableStream({
  start(controller) {
    controller.enqueue("chunk1");
    controller.enqueue("chunk2");
    controller.close();
  }
});

const reader = stream.getReader();
while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  console.log(value);
}
```

Backed by `System.IO.Pipelines.PipeReader` or a simple queue-based approach.

### 6.2 `WritableStream`

```typescript
const stream = new WritableStream({
  write(chunk) { console.log("received:", chunk); },
  close() { console.log("done"); },
});

const writer = stream.getWriter();
await writer.write("data");
await writer.close();
```

### 6.3 `TransformStream`

```typescript
const { readable, writable } = new TransformStream({
  transform(chunk, controller) {
    controller.enqueue(chunk.toUpperCase());
  }
});
```

---

## 7. Performance Considerations

- **`fetch()`** uses a shared `HttpClient` instance (best practice for .NET)
  with connection pooling. This means HTTP/2 multiplexing works automatically.
- **Streams** use `System.IO.Pipelines` for zero-copy I/O where possible.
- **Web Crypto** delegates to hardware-accelerated .NET crypto primitives.
- **AbortController** maps to `CancellationToken` — zero overhead when not used.
