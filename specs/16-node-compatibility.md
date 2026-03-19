# 16. Node.js Compatibility Plan

Target: Node.js v25 API surface. APIs are grouped into tiers by utility and frequency of use in real-world TypeScript projects, ordered for implementation priority.

---

## Current Implementation Status

| Module | Status | Coverage |
|--------|--------|----------|
| `path` | Partial | join, resolve, dirname, basename, extname, isAbsolute, normalize, parse, sep, delimiter |
| `fs` | Partial | readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync, rmdirSync, rmSync, copyFileSync, renameSync, appendFileSync, readFile (callback), writeFile (callback) |
| `fs/promises` | Partial | readFile, writeFile, mkdir, readdir, stat, unlink, rm, access |
| `crypto` | Minimal | randomUUID, randomBytes, createHash (sha256 only) |
| `events` | Partial | on, once, emit, off, removeListener, removeAllListeners, addListener, listeners, eventNames |
| `os` | Partial | platform, arch, hostname, homedir, tmpdir, cpus, freemem, totalmem, EOL, type, release |
| `process` | Partial | env, argv, cwd, exit, pid, platform, version, memoryUsage, hrtime |
| `buffer` | Minimal | Buffer.from (string, array), Buffer.alloc, Buffer.concat, Buffer.isBuffer, toString |
| `url` | Minimal | Legacy url.parse, url.format |
| `util` | Minimal | promisify, inspect (basic), format (basic), types (basic) |

---

## Tier 1: Essential (Most Used in Real Projects)

These are the APIs that virtually every Node.js project uses. Missing any of these breaks most npm packages.

### 1.1 `fs` — Complete Sync + Promises API

**Missing sync methods:**
- `accessSync(path[, mode])` — test file access permissions
- `chmodSync(path, mode)` — change file permissions
- `mkdtempSync(prefix)` — create temp directory
- `lstatSync(path)` — stat without following symlinks
- `realpathSync(path)` — resolve canonical path
- `readlinkSync(path)` — read symlink target
- `symlinkSync(target, path)` — create symlink
- `linkSync(existingPath, newPath)` — create hard link
- `truncateSync(path, len)` — truncate file
- `chownSync(path, uid, gid)` — change ownership
- `utimesSync(path, atime, mtime)` — set timestamps
- `openSync/closeSync/readSync/writeSync` — file descriptor operations

**Missing fs/promises methods:**
- `appendFile`, `copyFile`, `rename`, `chmod`, `chown`, `lstat`
- `mkdtemp`, `realpath`, `readlink`, `symlink`, `link`, `truncate`
- `utimes`, `watch`

**Missing callback methods:**
- All sync methods should have callback equivalents

**Pattern:** Use `[JSExport(Module = "fs")]` static class. Each method maps to `System.IO.File`/`Directory` calls.

### 1.2 `path` — Complete API

**Missing:**
- `relative(from, to)` — compute relative path
- `format(pathObject)` — build path from parts
- `toNamespacedPath(path)` — Windows namespace paths
- `matchesGlob(path, pattern)` — glob matching
- `posix` / `win32` — platform-specific variants

**Pattern:** Use existing `[JSExport(Module = "path")]` static class. Delegate to `System.IO.Path`.

### 1.3 `buffer` — Full Buffer API

**Missing instance methods:**
- `slice(start, end)` / `subarray(start, end)` — views
- `copy(target, targetStart, sourceStart, sourceEnd)` — copy bytes
- `write(string, offset, length, encoding)` — write string
- `fill(value, offset, end)` — fill buffer
- `includes(value)` / `indexOf(value)` / `lastIndexOf(value)` — search
- `compare(target)` / `equals(target)` — comparison
- `toJSON()` — JSON serialization
- `readUInt8/16/32`, `writeUInt8/16/32`, `readInt8/16/32`, etc. — typed reads/writes
- `readFloatBE/LE`, `readDoubleBE/LE`, `writeFloatBE/LE`, `writeDoubleBE/LE`
- `entries()`, `keys()`, `values()` — iterators
- `swap16()`, `swap32()`, `swap64()` — byte swapping

**Missing static methods:**
- `Buffer.byteLength(string, encoding)` — byte length of string
- `Buffer.compare(buf1, buf2)` — compare two buffers
- `Buffer.isEncoding(encoding)` — check encoding support

**Pattern:** Buffer should become a proper `[JSExport("Buffer")]` class with instance methods, backed by a `byte[]`. Current array-of-numbers approach is slow.

### 1.4 `process` — Complete API

**Missing:**
- `process.env` — full read/write env object (current: read-only stub)
- `process.argv` — proper argv array
- `process.stdout` / `process.stderr` / `process.stdin` — writable/readable streams
- `process.nextTick(callback)` — microtask scheduling
- `process.on('exit')` / `process.on('uncaughtException')` — event handlers
- `process.uptime()` — process uptime
- `process.cpuUsage()` — CPU time
- `process.versions` — component versions
- `process.execPath` — path to node executable
- `process.title` — process title
- `process.chdir(path)` — change working directory

**Pattern:** Mix of `[JSExport("process")]` static properties and `ICreatePrototype` for the event emitter behaviour.

### 1.5 `events` — Complete EventEmitter

**Missing:**
- `prependListener(event, fn)` — add to front
- `prependOnceListener(event, fn)` — once at front
- `listenerCount(event)` — count
- `rawListeners(event)` — get with wrappers
- `setMaxListeners(n)` / `getMaxListeners()` — limits
- `EventEmitter.listenerCount(emitter, event)` — static
- `EventEmitter.on(emitter, event)` — async iterator
- `EventEmitter.once(emitter, event)` — promise-based

**Pattern:** Existing `[JSExport("EventEmitter", Module = "events")]` class. Extend with missing methods.

---

## Tier 2: Common (Used by Many Projects)

### 2.1 `crypto` — Hash, HMAC, Random

**Missing:**
- `createHash` support for: md5, sha1, sha384, sha512 (currently sha256 only)
- `createHmac(algorithm, key)` — HMAC generation
- `randomInt(min, max)` — random integer
- `randomFill(buffer, callback)` — fill buffer randomly
- `timingSafeEqual(a, b)` — constant-time compare
- `hash(algorithm, data)` — one-shot hash
- `getHashes()` / `getCiphers()` — list supported algorithms

**Deferred:** Cipher/Decipher, Sign/Verify, DiffieHellman, ECDH, key management — complex, low priority for typical TS projects.

**Pattern:** `[JSExport(Module = "crypto")]` static class with `CryptoHash` as `[JSExport]` instance class.

### 2.2 `url` — WHATWG URL API

**Already have:** `URL` and `URLSearchParams` as `[JSExport]` in WebApis.

**Missing (node:url specific):**
- `url.fileURLToPath(url)` — convert file:// URL to path
- `url.pathToFileURL(path)` — convert path to file:// URL
- `url.format(URL, options)` — format WHATWG URL
- `url.urlToHttpOptions(url)` — convert URL to http options
- `url.domainToASCII(domain)` / `url.domainToUnicode(domain)` — punycode

**Pattern:** `[JSExport(Module = "url")]` static class.

### 2.3 `querystring` — Query String Parsing

**Missing (entire module):**
- `querystring.parse(str)` — parse query string to object
- `querystring.stringify(obj)` — object to query string
- `querystring.escape(str)` — URL encode
- `querystring.unescape(str)` — URL decode

**Pattern:** `[JSExport(Module = "querystring")]` static class.

### 2.4 `util` — Utility Functions

**Missing:**
- `util.inspect` — full options support (depth, colors, maxArrayLength)
- `util.format` — all format specifiers (%s, %d, %i, %f, %j, %o, %O)
- `util.deprecate(fn, msg)` — deprecation wrapper
- `util.isDeepStrictEqual(a, b)` — deep equality
- `util.callbackify(fn)` — promise to callback
- `util.types` — full type checkers (isPromise, isMap, isSet, isRegExp, etc.)
- `util.parseArgs(config)` — CLI argument parsing
- `util.styleText(format, text)` — ANSI styling

**Pattern:** Extend existing `[JSExport(Module = "util")]` static class.

### 2.5 `timers` — Timer Functions

**Already have:** setTimeout, setInterval, clearTimeout, clearInterval as globals.

**Missing:**
- `setImmediate(callback)` / `clearImmediate(id)` — next-tick scheduling
- `timers/promises` — `setTimeout`, `setInterval`, `setImmediate` as promises

**Pattern:** Extend existing `Globals.Timer` class. Add `timers/promises` as `[JSExport(Module = "timers/promises")]`.

### 2.6 `assert` — Testing Assertions

**Missing (entire module):**
- `assert(value)` / `assert.ok(value)` — truthy check
- `assert.strictEqual(a, b)` / `assert.notStrictEqual(a, b)` — strict equality
- `assert.deepStrictEqual(a, b)` / `assert.notDeepStrictEqual(a, b)` — deep equality
- `assert.throws(fn, error)` — expect throw
- `assert.rejects(asyncFn, error)` — expect rejection
- `assert.fail(message)` — explicit fail
- `assert.match(string, regexp)` — regex match
- `assert.ifError(value)` — error check

**Pattern:** `[JSExport(Module = "assert")]` static class. Throws `AssertionError` (a JS Error subclass).

---

## Tier 3: Infrastructure (Server-side Projects)

### 3.1 `http` / `https` — HTTP Server & Client

**Missing (entire modules):**
- `http.createServer(handler)` — create HTTP server
- `http.request(options)` / `http.get(url)` — HTTP client
- `Server`, `IncomingMessage`, `ServerResponse` classes
- `https` — TLS-wrapped HTTP

**Already have:** `fetch()` as a WebAPI. HTTP server is new.

**Pattern:** `[JSExport(Module = "http")]` with `HttpServer`, `IncomingMessage`, `ServerResponse` instance classes. Backed by `System.Net.HttpListener` or Kestrel.

**Complexity:** High. This is the largest single implementation effort.

### 3.2 `stream` — Streams API

**Missing (mostly):**
- `Readable` — base readable stream class
- `Writable` — base writable stream class
- `Duplex` — bidirectional stream
- `Transform` — transform stream
- `pipeline(source, ...transforms, dest)` — pipe with error handling
- `finished(stream)` — completion detection

**Already have:** Basic `ReadableStream`/`WritableStream`/`TransformStream` in WebApis (WHATWG Streams).

**Pattern:** Node streams are different from WHATWG streams. Need `[JSExport(Module = "stream")]` with EventEmitter-based classes.

**Complexity:** High. Many npm packages depend on Node streams.

### 3.3 `child_process` — Process Spawning

**Missing (entire module):**
- `exec(command, callback)` / `execSync(command)` — shell execution
- `spawn(command, args)` — process spawning with streaming
- `execFile(file, args)` — direct execution without shell
- `fork(module)` — spawn Node.js child with IPC

**Pattern:** `[JSExport(Module = "child_process")]` backed by `System.Diagnostics.Process`.

### 3.4 `net` — TCP/IPC Sockets

**Missing (entire module):**
- `net.createServer()` — TCP server
- `net.createConnection()` — TCP client
- `net.Socket` class

**Pattern:** `[JSExport(Module = "net")]` backed by `System.Net.Sockets`.

---

## Tier 4: Specialized (As Needed)

### 4.1 `dns` — DNS Resolution
- `dns.lookup(hostname)`, `dns.resolve(hostname)`, `dns.reverse(ip)`
- Pattern: `System.Net.Dns`

### 4.2 `zlib` — Compression
- `zlib.gzip(buffer)`, `zlib.gunzip(buffer)`, `zlib.deflate(buffer)`, `zlib.inflate(buffer)`
- Already have CompressionStream/DecompressionStream in WebApis
- Pattern: `System.IO.Compression`

### 4.3 `string_decoder` — String Decoding
- `StringDecoder` class for multi-byte character handling
- Pattern: `System.Text.Decoder`

### 4.4 `readline` — Line-by-Line Input
- `readline.createInterface(options)` — interactive input
- Pattern: `Console.ReadLine` + EventEmitter

### 4.5 `worker_threads` — Multi-threading
- `Worker`, `isMainThread`, `parentPort`, `workerData`
- Pattern: `System.Threading`

### 4.6 `tls` — TLS/SSL
- `tls.createServer()`, `tls.connect()`
- Pattern: `System.Net.Security.SslStream`

### 4.7 `cluster` — Process Clustering
- Load balancing across CPU cores
- Pattern: Multiple `System.Diagnostics.Process` instances

---

## Tier 5: Won't Implement (Native/Incompatible)

These APIs are fundamentally incompatible with AOT-compiled .NET or are Node-specific internals:

- `vm` — V8 virtual machine contexts (no V8 in .NET)
- `v8` — V8 engine API (N/A)
- `inspector` — V8 debugging protocol (N/A)
- `async_hooks` — V8 async tracking (could partial with .NET diagnostics)
- `perf_hooks` — V8 performance (already have `performance` WebAPI)
- `diagnostics_channel` — V8 diagnostics
- `trace_events` — V8 tracing
- `domain` — deprecated
- `punycode` — deprecated (use WHATWG URL)
- `repl` — interactive REPL (doesn't apply to AOT)
- `c++ addons` / `node-api` — native modules (N/A)
- `single executable` — Node-specific packaging (N/A)
- `wasi` — WebAssembly (different runtime)

---

## Implementation Order

Based on the tiers above, the recommended implementation order is:

### Phase 1: Complete Existing Modules
1. Complete `path` (relative, format)
2. Complete `events` (prependListener, listenerCount, setMaxListeners)
3. Complete `process` (env as object, argv, nextTick, stdout/stderr)
4. Complete `fs` sync API (access, chmod, mkdtemp, lstat, realpath)
5. Complete `fs/promises` (all sync equivalents)
6. Complete `crypto` (all hash algorithms, createHmac, randomInt)
7. Complete `util` (full inspect, format, types, deprecate)

### Phase 2: New Essential Modules
8. `querystring` module (small, self-contained)
9. `assert` module (useful for testing)
10. `timers/promises` module
11. Rewrite `buffer` as proper byte-backed class with full API

### Phase 3: Server Infrastructure
12. `stream` module (Readable, Writable, Transform, pipeline)
13. `http` / `https` modules (server + client)
14. `child_process` module (exec, spawn)
15. `net` module (TCP sockets)

### Phase 4: Specialized
16. `dns` module
17. `zlib` module
18. `string_decoder` module
19. `readline` module

### Phase 5: Advanced
20. `worker_threads` module
21. `tls` module
22. `cluster` module

---

## Implementation Patterns

All implementations should follow the established patterns:

1. **Use `[JSExport(Module = "...")]`** for module registration
2. **Use `[JSExport("ClassName")]`** for constructable classes
3. **Static classes** for pure-function modules (path, fs, querystring)
4. **Instance classes** for stateful objects (EventEmitter, Hash, Server)
5. **Use `ICreatePrototype`** only when `[JSExport]` can't express the binding
6. **Use `EncodingHelper`** for text encoding operations
7. **Use `JSBindingRegistry.Wrap()`** for returning C# instances as JS objects
8. **Callbacks** via `EventLoop.EnqueueMicrotask()` for async operations
9. **Error handling** via `JSTypeError`, `JSRangeError`, or Node-style error objects with `code` property
