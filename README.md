# TsClr

TsClr is an ahead-of-time compiler that compiles TypeScript directly to .NET CIL (Common Intermediate Language). The compiled output runs natively on the .NET runtime — no interpreter, no V8, no JavaScript engine.

```
TypeScript Source (.ts)
        |
        v
+------------------+
|  TypeScript API   |  Parse + type-check using the official TypeScript compiler
+--------+---------+
         |
         v
+------------------+
|    Lowering       |  Transform ES2015+ features into a simpler IR
+--------+---------+
         |
         v
+------------------+
|    TsClr IR       |  Intermediate representation -- typed expression/statement tree
+--------+---------+
         |
         v
+------------------+
|   CIL Emission    |  Generate .NET IL assembly text
+--------+---------+
         |
         v
+------------------+
|     ilasm         |  .NET IL assembler produces a managed DLL
+--------+---------+
         |
         v
+------------------+
|   .NET Runtime    |  JIT-compiled to native code, runs with TsClr.Runtime
+------------------+
```

## Quick Start

```bash
# Install dependencies
npm install

# Build and run a TypeScript file
npm run tsclr -- run myapp.ts

# Build only (produces .NET assembly in .out/)
npm run tsclr -- build myapp.ts

# Build a project with npm dependencies (e.g. hono)
npm run example:hono

# Run tests
npx vitest run

# Run test262 conformance suite
npm run test262
```

## Project Structure

```
src/
  TsClr/                          Compiler (TypeScript, runs on Node.js)
  TsClr.Runtime/                  Runtime library (.NET 10)
  TsClr.Node/                     Node.js API compatibility layer
  TsClr.Extensions.PackageShims/  Package-level shims and bindings

examples/
  basic/                           Simple console output
  webserver/                       HTTP server using Node.js http module
  hono/                            Web framework (Hono) with npm dependency compilation
  express/                         Express.js web server
  http-bench/                      HTTP server benchmark

test/                              Unit and e2e tests (vitest)
test262/                           TC39 test262 conformance runner
performance/                       Benchmarks (fibonacci, prime sieve, etc.)
```

---

## The Compiler (`src/TsClr/`)

The compiler is written in TypeScript and runs on Node.js. It transforms TypeScript source into .NET CIL text, which is then assembled into a .NET DLL by `ilasm`.

### Pipeline

The compiler has four phases:

**1. Parsing** -- Uses the official TypeScript compiler API (`typescript` package) to parse and type-check source files. Type information flows through to the emitter for optimization decisions (e.g. a variable known to be `number` can be stored as a raw `float64`).

**2. Lowering** (`src/TsClr/lowering/`) -- Transforms the TypeScript AST into TsClr's intermediate representation (IR). Uses a strategy pattern where each language feature is a separate lowerer module:

| Directory | What it handles |
|---|---|
| `statements/` | `if`, `for`, `while`, `try/catch`, `class`, `function`, `var`/`let`/`const`, `enum`, `namespace` |
| `expressions/` | Operators, destructuring, literals, property access, class expressions, async/await, yield, template literals, regex |
| `class-member-utils.ts` | Shared logic for class member lowering (methods, properties, accessors, constructor) |
| `async-helpers.ts` | Unified async/generator/destructuring wrapping for all function-like constructs |
| `closure-analyzer.ts` | Static analysis: which variables are captured by inner functions |

The IR is a typed tree of statements and expressions (`src/TsClr/ir/nodes.ts`) that maps closely to JavaScript semantics but is simpler than the full TypeScript AST.

**3. CIL Emission** (`src/TsClr/emit/`) -- Generates .NET IL assembly text from the IR. The emitter has dual code paths:

- **Static path** -- When TypeScript proves a value is a `number`, the emitter generates raw `float64` CIL arithmetic (as fast as C#). Pure numeric functions get a `$fast` variant that operates entirely on `float64` with zero boxing.
- **Dynamic path** -- For untyped or mixed-type code, values flow through `JSValue` with runtime type dispatch.

Key emitter modules:

| File | Responsibility |
|---|---|
| `expression-writer.ts` | Emits all expression types (calls, property access, literals, operators, assignments) |
| `statement-writer.ts` | Emits control flow (if/for/while/try-catch), variable declarations, class/function declarations |
| `function-writer.ts` | Function lifecycle: parameter extraction, closure environment setup, mapped arguments, TDZ |
| `assembly-writer.ts` | Assembly metadata, module initialization, entry point |
| `local-class-emitter.ts` | Classes declared inside functions (closure-aware) |
| `module-class-registration.ts` | Top-level class declarations and static members |
| `super-rewriter.ts` | Rewrites `super()` calls and `super.method` access for CIL compatibility |
| `emit-state.ts` | Shared mutable state across all emitters (locals, closures, loop/try stacks) |
| `closure-analysis.ts` | Runtime closure slot allocation (maps variable names to `ClosureEnv` array indices) |

**4. Assembly** -- The CLI writes the IL text to a `.il` file, generates an `.ilproj`, and invokes `dotnet build` which runs `ilasm` to produce the final `.dll`.

### CLI (`src/TsClr/cli.ts`)

```bash
# Single file
node -r ./src/TsClr/register.cjs src/TsClr/cli.ts build myapp.ts

# Project with npm dependencies (reads package.json)
node -r ./src/TsClr/register.cjs src/TsClr/cli.ts build ./examples/hono/package.json

# Build and run
node -r ./src/TsClr/register.cjs src/TsClr/cli.ts run myapp.ts

# Release mode (optimizations enabled)
node -r ./src/TsClr/register.cjs src/TsClr/cli.ts build myapp.ts --release
```

When building a `package.json` project, the CLI:
1. Detects npm dependencies from `package.json`
2. Compiles each dependency into a separate .NET DLL (CJS packages are bundled first, ESM packages are compiled directly)
3. Compiles the project source with references to the dependency DLLs
4. Produces a runnable .NET assembly with all dependencies

---

## The Runtime (`src/TsClr.Runtime/`)

A .NET 10 class library that provides JavaScript runtime semantics. The compiled IL references these types for all dynamic operations.

### Core Types (`CilBinding/`)

| Type | Description |
|---|---|
| `JSValue` | 16-byte discriminated union struct. Numbers and booleans are stored inline (no heap allocation). Objects, strings, symbols, and BigInts are stored as references. This is the universal currency type -- every CIL local and parameter is a `JSValue`. |
| `JSObject` | JavaScript object with an ordered property dictionary (`OrderedDictionary`) and prototype chain. Supports `DefineOwnProperty`, `GetOwnPropertyDescriptor`, and the full ES property descriptor model. |
| `JSFunction` | Wraps a .NET `Func<JSValue, JSValue[], JSValue>` delegate with JS calling conventions, closure environment (`ClosureEnv`), bound `this` for arrow functions, and `Construct()` for `new` calls. |
| `JSArray` | Dense array backed by `List<JSValue>` with ES array semantics (`.length`, sparse index handling). |
| `JSRegExp` | Regular expression backed by .NET `Regex` with ES flag semantics. |
| `JSBigInt` | Arbitrary-precision integer backed by `System.Numerics.BigInteger`. |
| `JSSymbol` | ES Symbol with unique identity and well-known symbols (`Symbol.iterator`, `Symbol.toPrimitive`, etc.). |
| `JSProxy` | ES Proxy with trap handlers (`get`, `set`, `has`, `deleteProperty`, etc.). |
| `InlineCache` | Monomorphic inline cache for fast repeated property access on the same object shape. |

### Operations (`Operations/`)

Runtime helpers called by the compiled CIL for operations that can't be expressed as simple IL instructions:

| File | What it provides |
|---|---|
| `JSRuntime.cs` | Arithmetic (`Add`, `Subtract`, `Multiply`, etc.), bitwise ops, `typeof`, unary operators |
| `JSRuntime.Comparison.cs` | `AbstractEquals`, `StrictEquals`, `LessThan`, `GreaterThan` with full ES comparison semantics (NaN handling, type coercion, BigInt/String mixed comparisons) |
| `JSRuntime.Helpers.cs` | `CreateArgumentsObject`, `SpreadIntoArray`, `IteratorClose`, `ObjectRest`, `DefineAccessor`, `RequireObjectCoercible`, `ToPropertyKey` |
| `GeneratorHelpers.cs` | `createLazyIterator`, yield/next protocol, `GeneratorReturnException` |
| `AsyncHelpers.cs` | `AwaitSync` -- synchronous Promise resolution by pumping the event loop |

### Builtins (`Builtins/`)

ES2015+ standard library implementations. Each is a C# class that registers methods on the corresponding prototype or constructor:

`Array`, `ArrayBuffer`, `Boolean`, `DataView`, `Date`, `Error` (+ subtypes), `Function`, `Iterator`, `Map`, `Number`, `Object`, `Promise`, `Proxy`, `Reflect`, `RegExp`, `Set`, `SharedArrayBuffer`, `String`, `Symbol`, `TextDecoder`, `TextEncoder`, `TypedArray` (all variants), `WeakMap`, `WeakRef`, `WeakSet`

### Web Platform APIs (`WebApis/`)

WinterCG-compatible Web API implementations:

`AbortController`/`AbortSignal`, `Blob`, `CompressionStream`/`DecompressionStream`, `crypto.subtle`, `Event`/`EventTarget`, `fetch`/`Request`/`Response`/`Headers`, `FormData`, `Navigator`, `Performance`, `ReadableStream`/`WritableStream`/`TransformStream`, `TextEncoder`/`TextDecoder`, `URL`/`URLSearchParams`, `XMLHttpRequest`

### Event Loop (`Async/`)

| Type | Description |
|---|---|
| `EventLoop` | Microtask and macrotask queues implementing the JS event loop model. Supports `setTimeout`, `setInterval`, `queueMicrotask`. Uses `Thread.Sleep(1)` polling with active handle tracking for server keep-alive. |
| `JSPromise` | Full Promise state machine (`Pending`/`Fulfilled`/`Rejected`) with `.then()` chaining, microtask-scheduled callbacks, and `EventLoopSynchronizationContext` for routing .NET `Task` continuations through the JS microtask queue. |

### Binding System (`CilBinding/JSBindingRegistry.cs`)

An attribute-driven system for exposing C# types to JavaScript. Public methods, properties, and fields on C# classes decorated with `[JSExport]` are automatically discovered and registered:

```csharp
[JSExport(Module = "crypto")]
public static class Crypto
{
    public static JSValue RandomBytes(JSValue[] args) { /* ... */ }
    public static JSValue CreateHash(JSValue[] args) { /* ... */ }
}
```

The registry scans assemblies for `[JSExport]` types and installs them on the global object or as module exports. Method dispatch uses the `JSBindingRegistry` which maps property names to C# delegates.

---

## Node.js Compatibility (`src/TsClr.Node/`)

A .NET library that implements Node.js core modules so that npm packages that depend on Node APIs can run on TsClr. Each module is a C# class registered via `[JSExport(Module = "...")]`:

| Module | Implementation | Notes |
|---|---|---|
| `fs` | `Fs.cs`, `FsPromises.cs` | Sync and promise APIs. `readFileSync`, `writeFileSync`, `existsSync`, `mkdirSync`, `readdirSync`, `statSync`, `promises.readFile`, etc. |
| `path` | `Path.cs` | `join`, `resolve`, `dirname`, `basename`, `extname`, `normalize`, `isAbsolute`, `relative`, `sep`, `delimiter` |
| `os` | `Os.cs` | `platform`, `arch`, `homedir`, `tmpdir`, `cpus`, `EOL`, `hostname` |
| `http` | `Http.cs` | `createServer` with `HttpListener`-backed server, `IncomingMessage`, `ServerResponse`. Supports `request`, `get`. |
| `http2` | `Http2.cs` | Stub for http2 detection (used by `@hono/node-server`) |
| `events` | `EventEmitter.cs` | `on`, `once`, `emit`, `removeListener`, `removeAllListeners` |
| `crypto` | `Crypto.cs` | `randomBytes`, `createHash` (md5, sha1, sha256, sha512), `randomUUID`, `randomInt` |
| `buffer` | `Buffer.cs`, `BufferModule.cs` | `Buffer.from`, `Buffer.alloc`, `Buffer.concat`, `toString`, `slice` |
| `stream` | `Stream.cs` | `Readable`, `Writable`, `Transform`, `PassThrough`, `pipeline` |
| `child_process` | `ChildProcess.cs` | `execSync` |
| `util` | `Util.cs` | `inspect`, `format`, `types.isPromise`, `promisify`, `inherits` |
| `process` | `Process.cs` | `env`, `argv`, `cwd()`, `exit()`, `stdout`, `stderr`, `platform`, `version` |
| `dns` | `Dns.cs` | `lookup`, `resolve` |
| `net` | `Net.cs` | `createServer`, `Socket` |
| `tls` | `Tls.cs` | Stub (`connect` returns a socket-like object) |
| `querystring` | `QueryString.cs` | `parse`, `stringify`, `escape`, `unescape` |
| `string_decoder` | `StringDecoder.cs` | `write`, `end` |
| `readline` | `Readline.cs` | `createInterface`, `question` |
| `tty` | `Tty.cs` | `isatty` |
| `zlib` | `Zlib.cs` | `gzipSync`, `gunzipSync`, `deflateSync`, `inflateSync` |
| `assert` | `Assert.cs` | `ok`, `strictEqual`, `deepStrictEqual`, `throws`, `rejects` |
| `worker_threads` | `WorkerThreads.cs` | `isMainThread`, `parentPort` (stub) |
| `timers/promises` | `TimersPromises.cs` | `setTimeout` returning a Promise |

When compiled code does `require('fs')` or `import fs from 'fs'`, the module resolver returns the C# implementation from this library.

---

## Package Shims (`src/TsClr.Extensions.PackageShims/`)

Some npm packages need polyfills or shims for APIs that don't exist in TsClr's runtime. The `PackageShims` project provides these as a .NET library that's automatically referenced by compiled assemblies.

The `ShimInstaller` class scans the assembly for `[JSExport]` types and registers them with the realm. This is where additional global constructors or module-level types can be added without modifying the core runtime.

---

## npm Dependency Compilation

When you point the CLI at a `package.json`, TsClr compiles npm dependencies into .NET DLLs:

```bash
node -r ./src/TsClr/register.cjs src/TsClr/cli.ts build ./examples/hono/package.json
```

The process:

1. **Dependency detection** -- Reads `dependencies` from `package.json` and resolves installed versions from `node_modules`
2. **Module type detection** -- Checks if the package is ESM or CJS (via the `type` field and `exports` map)
3. **Bundling (CJS)** -- CJS packages are bundled into a single file using a built-in bundler that resolves `require()` calls and wraps each module in a closure
4. **Direct compilation (ESM)** -- ESM packages are compiled directly from the source files, preserving module structure
5. **IL generation** -- Each dependency is compiled to a separate `.il` file and assembled into its own .NET DLL
6. **Linking** -- The main project's `.ilproj` references all dependency DLLs. Cross-module imports are resolved at runtime via `ModuleResolver`

This means frameworks like **Hono** (24 ESM modules) and **Express** (CJS with many dependencies) can be compiled and run on .NET.

---

## Performance

For typed numeric code, TsClr matches V8 performance:

| Benchmark | TsClr (.NET Release) | Node.js (V8) |
|---|---|---|
| Fibonacci (30) | 5ms | 5ms |
| Prime sieve (100k) | 21ms | 2ms |
| Object access (50k) | 21ms | 1ms |

Key optimizations:
- **Struct JSValue** -- Numbers stored inline, no heap allocation for arithmetic
- **Type-aware locals** -- TypeScript `number` variables stored as raw `float64`
- **`$fast` variants** -- Pure numeric functions compile to raw CIL arithmetic (no JSValue)
- **`$typed` variants** -- Typed function params skip JSValue unpacking
- **Devirtualized calls** -- Known function targets called directly (skips dynamic dispatch)
- **Arity-specific dispatch** -- 0-6 arg calls use `CallFunc0`..`CallFunc6` (no array allocation)
- **Inline caches** -- Monomorphic property access caches for repeated access on same shape
- **String-keyed property constants** -- Property name strings are hoisted to static fields (allocated once)

---

## Testing

```bash
# Unit / e2e tests
npx vitest run

# test262 conformance (200 test quick check)
npm run test262:quick

# test262 conformance (full 10K run)
npm run test262 -- --limit 10000

# Benchmarks
npm run perf
```

### test262 Conformance

TsClr runs the [TC39 test262](https://github.com/tc39/test262) test suite. Current status:
- **100%** pass rate on 200-test sample
- **~96.5%** pass rate on 10,000-test sample (142 failures, mostly in areas requiring separate param/body scopes, iterator close protocol edge cases, and named function expression bindings)

---

## Examples

### Hello World

```typescript
// hello.ts
console.log("Hello from TsClr!");
```

```bash
node -r ./src/TsClr/register.cjs src/TsClr/cli.ts run hello.ts
```

### HTTP Server (Node.js API)

```typescript
// server.ts
const http = require('http');
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Hello from TsClr!');
});
server.listen(3000, () => console.log('Listening on :3000'));
```

### Hono Web Framework

```typescript
// src/index.ts
import { serve } from '@hono/node-server'
import { Hono } from 'hono'

const app = new Hono()
app.get('/', (c) => c.text('Hello Hono!'))

serve({ fetch: app.fetch, port: 3000 }, (info) => {
  console.log(`Server running on http://localhost:${info.port}`)
})
```

```bash
node -r ./src/TsClr/register.cjs src/TsClr/cli.ts build ./examples/hono/package.json
dotnet .out/bin/Debug/net11.0/my-app.dll
# => Server running on http://localhost:3000
# => curl http://localhost:3000  =>  Hello Hono!
```

---

## How the Compiler Handles Key Features

| Feature | Strategy |
|---|---|
| **Classes** | Lowered to constructor functions + prototype methods. Private fields (`#field`) mangled to `__priv_field` with non-enumerable storage. |
| **Async/Await** | Async function bodies wrapped in `try/catch` that converts exceptions to `Promise.reject`. `await` compiles to `$runtime_awaitSync` which pumps the event loop. |
| **Generators** | Body wrapped in a closure passed to `$runtime_createLazyIterator`. Yield points use a collector function. Return values piped through the iterator protocol. |
| **Destructuring** | Lowered to sequential property/element access with iterator protocol support. Array destructuring uses `GetIterator`/`IteratorStep`/`IteratorClose`. |
| **Closures** | Two-phase analysis: lowering detects captures, emission allocates `ClosureEnv` slots. `ClosureEnv` is a thread-local stack of arrays shared between parent and child functions. |
| **Modules** | Each source file becomes a .NET static class. Imports resolve via `ModuleResolver` (internal modules via static field access, npm packages via separate DLLs, Node.js APIs via `TsClr.Node`). |
| **Spread/Rest** | `...args` compiles to `CreateRestArray`. Spread in calls uses `SpreadIntoArray` + variadic dispatch. |
| **Template literals** | Compiled to string concatenation via `JSRuntime.Add`. Tagged templates pass a template array + substitutions. |
| **Typeof/Instanceof** | `typeof` dispatches on `JSValue.Type` enum. `instanceof` checks the prototype chain via `JSRuntime.InstanceOf`. |
| **for-of** | Calls `GetIterator` + loops with `IteratorStep`. `IteratorClose` called on early exit. |
| **Proxy** | Full trap dispatch through `JSProxy` with handler object. |

## License

ISC
