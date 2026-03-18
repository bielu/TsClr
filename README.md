# TsClr Documentation

TsClr is an ahead-of-time compiler that compiles TypeScript directly to .NET CIL (Common Intermediate Language). The compiled output runs natively on the .NET runtime — no interpreter, no V8, no JavaScript engine.

## How It Works

```
TypeScript Source (.ts)
        │
        ▼
┌─────────────────┐
│  TypeScript API  │  Parse + type-check using the official TypeScript compiler
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│    Lowering      │  Transform ES2015+ features into a simpler IR
│  (Strategy Pattern) │  Each language feature is a separate lowerer
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│    TsClr IR      │  Intermediate representation — typed expression/statement tree
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│   CIL Emission   │  Generate .NET IL assembly text
│  (.il output)    │  Static type paths for numbers, dynamic for objects
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│     ilasm        │  .NET IL assembler produces a managed DLL
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│   .NET Runtime   │  JIT-compiled to native code, runs with TsClr.Runtime
└─────────────────┘
```

## Architecture

### Compiler (`src/TsClr/`)

The compiler is written in TypeScript and runs on Node.js. It has four phases:

**1. Parsing** — Uses the official TypeScript compiler API to parse and type-check source files. Type information flows through to the emitter for optimization decisions.

**2. Lowering** — Transforms the TypeScript AST into TsClr's intermediate representation (IR). Uses a strategy pattern where each language feature (destructuring, classes, async/await, generators, etc.) is a separate lowerer module.

**3. Closure Analysis** — Identifies captured variables across function boundaries and determines which variables need closure environments vs. local storage.

**4. CIL Emission** — Generates .NET IL assembly text from the IR. The emitter has dual paths:
- **Static path** — When TypeScript proves a value is a number, the emitter generates raw `float64` CIL arithmetic (as fast as C#)
- **Dynamic path** — For untyped or mixed-type code, values flow through `JSValue` with runtime type dispatch

### Runtime (`src/TsClr.Runtime/`)

A .NET class library that provides the JavaScript runtime semantics:

- **`JSValue`** — A 16-byte struct representing any JavaScript value. Numbers and booleans are inline (no heap allocation). Objects and strings are stored as references.
- **`JSObject`** — JavaScript object with ordered property map and prototype chain.
- **`JSFunction`** — Wraps .NET delegates with JS calling conventions and closure support.
- **`JSArray`** — Dense array backed by `List<JSValue>`.
- **`Builtins/`** — ES2015+ standard library (Map, Set, Promise, TypedArray, Date, RegExp, etc.)
- **`WebApis/`** — WinterTC Web Platform APIs (fetch, URL, AbortController, Blob, Streams, etc.)
- **`Node/`** — Node.js compatibility modules (fs, path, os, crypto, events, etc.)
- **`Globals/`** — Attribute-driven binding system for exposing C# APIs to JavaScript

### Binding System (`src/TsClr.Runtime/Globals/`)

A convention-based system for mapping C# classes to JavaScript APIs. Public members are exposed automatically — see [Runtime Bindings](/docs/runtime-bindings.md) for the full guide.

```csharp
[JSObject("AbortController")]
public class AbortControllerBinding
{
    public JSValue Signal => _signal.ToJSValue();
    public void Abort(JSValue[] args) { /* ... */ }
}
```

### Event Loop (`src/TsClr.Runtime/Async/`)

Microtask and macrotask queues implementing the JavaScript event loop model. Supports `setTimeout`, `setInterval`, `queueMicrotask`, and Promise resolution.

## CLI Usage

```bash
# Build TypeScript to a .NET assembly
npx ts-node src/TsClr/cli.ts build myapp.ts

# Build and run immediately
npx ts-node src/TsClr/cli.ts run myapp.ts

# Build in Release mode
npx ts-node src/TsClr/cli.ts build myapp.ts --release
```

## Project Structure

```
src/
  TsClr/                      Compiler (TypeScript, runs on Node.js)
    cli.ts                     CLI entry point (build, run commands)
    compiler/                  Compilation orchestrator
    ir/                        Intermediate representation
    lowering/                  AST → IR transformation
      statements/              Statement lowerers (if, for, class, etc.)
      expressions/             Expression lowerers (operators, literals, etc.)
    emit/                      IR → CIL code generation
      expression-writer.ts     Expression emission (~950 lines)
      statement-writer.ts      Statement emission
      function-writer.ts       Function + class emission
      assembly-writer.ts       Module + assembly metadata

  TsClr.Runtime/               Runtime library (.NET 10)
    JSValue.cs                 Core value type (16-byte discriminated union struct)
    JSObject.cs                Object with prototype chain
    JSFunction.cs              Function with closure support
    JSArray.cs                 Dense array
    Builtins/                  ES standard library implementations
    WebApis/                   Web Platform API implementations
    Node/                      Node.js module implementations
    Globals/                   Attribute-driven binding system
    Operations/                Runtime operations (arithmetic, comparison, etc.)
    Async/                     Event loop + Promise
    Modules/                   Module resolution + bootstrapper
    Environment/               Realm (global execution context)

test/
  e2e/                         End-to-end tests (335 tests across 17 files)
  helpers/                     Test utilities (compile-and-run helper)

performance/
  benchmark.ts                 Performance benchmarks (sieve, fibonacci, etc.)

specs/
  00-overview.md ... 15-web-apis.md    Detailed specification documents

docs/
  README.md                    This file
  runtime-bindings.md          Binding system guide
```

## Performance

The compiler generates optimized CIL that the .NET JIT compiles to native code. For typed numeric code, TsClr matches V8 performance:

| Benchmark | TsClr (.NET Release) | Node.js (V8) |
|---|---|---|
| Fibonacci (30) | 5ms | 5ms |
| Prime sieve (100k) | 21ms | 2ms |
| Object access (50k) | 21ms | 1ms |

Key optimizations:
- **Struct JSValue** — Numbers inline, no heap allocation
- **Type-aware locals** — TypeScript `number` variables stored as raw `float64`
- **`$fast` variants** — Pure numeric functions compile to raw CIL arithmetic
- **`$typed` variants** — Typed function params skip JSValue unpacking
- **Devirtualized calls** — Known function targets called directly
- **Arity-specific dispatch** — 0-3 arg calls avoid array allocation
- **String-keyed property access** — Avoids JSString wrapper allocation

## Testing

```bash
# Run all tests
npx vitest run

# Run specific test file
npx vitest run test/e2e/primitives.test.ts

# Run benchmarks
npx ts-node src/TsClr/cli.ts build performance/benchmark.ts --release
dotnet .out/bin/Release/net10.0/benchmark.dll
```

## Documentation

- [Runtime Bindings](/docs/runtime-bindings.md) — How to expose C# APIs to JavaScript using the attribute-driven binding system
- `specs/` — Detailed specification documents covering every aspect of the compiler and runtime
