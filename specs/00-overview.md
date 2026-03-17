# TsClr Compiler Specification — Overview

**Version:** 0.1.0-draft
**Target:** TypeScript 7.0 → .NET 10 CLR (MSIL/CIL)

---

## 1. Project Goal

TsClr is an ahead-of-time (AOT) compiler that translates TypeScript source code into
Common Intermediate Language (CIL) assemblies that execute natively on the .NET Common
Language Runtime (CLR). The compiler implements the full ECMAScript 2026 specification
(as tracked by TC39) and all TypeScript language features through version 7.0.

### 1.1 Design Principles

1. **Semantic fidelity** — Every conformant ECMAScript program must behave identically
   under TsClr as it would under V8/SpiderMonkey/JSC. TC39 test262 is the oracle.
2. **Type-directed optimization** — Where TypeScript's static types provide guarantees,
   the compiler may emit more efficient CIL (e.g., unboxed `int32` arithmetic instead
   of dynamic dispatch) while preserving observable semantics.
3. **CLR citizenship** — Compiled assemblies are first-class .NET assemblies. They can
   be referenced from C#/F#, participate in NuGet packaging, and use standard .NET
   tooling (debuggers, profilers, analyzers).
4. **Progressive interop** — TypeScript code can import .NET types via `clr:` specifiers.
   .NET code can consume TsClr-compiled types via their generated public API surface.
5. **Extensible runtime** — The runtime support library exposes a binding provider SPI
   that allows third-party modules (e.g., a Node.js compatibility layer) to register
   native implementations for host APIs.

### 1.2 Node Project Compilation

The primary compilation workflow starts from a **`package.json`** file — the same
entry point as any Node.js project. TsClr resolves the module graph, compiles all
TypeScript/JavaScript sources to CIL, handles `node_modules` dependencies, and
produces a .NET assembly that can be run with `dotnet exec`. This means existing
Node.js projects can be compiled to .NET with minimal changes.

See [01-architecture.md §1](./01-architecture.md) and [06-module-system.md §10](./06-module-system.md)
for full details.

### 1.3 Non-Goals (for v1)

- JIT or interpreted execution mode (we compile AOT only).
- Full Node.js API compatibility in the core compiler (this is a separate layer via
  the `TsClr.Node` binding provider — see [10-extensibility.md](./10-extensibility.md)).
- Source-level debugging in IDEs (source maps to IL are a follow-up).
- WebAssembly output (we target CLR only).

---

## 2. Architectural Summary

```
┌─────────────────────────────────────────────────────────────────────┐
│                        TsClr Compiler Pipeline                      │
├─────────────┬──────────────┬───────────────┬────────────────────────┤
│  1. PARSE   │  2. ANALYZE  │  3. LOWER     │  4. EMIT               │
│             │              │               │                        │
│ TypeScript  │ Type check   │ Desugar TS &  │ Walk TsClr-IR          │
│ Compiler    │ via TS API   │ ES features   │ → emit CIL text (.il)  │
│ API (parse  │              │ to TsClr-IR   │ or CIL bytecode        │
│ + bind +    │ Collect type │ (a typed,     │                        │
│ check)      │ information  │ lowered AST)  │ Produce .NET assembly  │
│             │ per node     │               │ via ilasm / direct PE  │
└─────────────┴──────────────┴───────────────┴────────────────────────┘
         │                                              │
         │          ┌──────────────────────┐            │
         └─────────►│  TsClr.Runtime.dll   │◄───────────┘
                    │  (support library)    │
                    │                      │
                    │  • JSValue hierarchy │
                    │  • Prototype chains  │
                    │  • Dynamic dispatch  │
                    │  • Built-in objects  │
                    │  • Module loader     │
                    │  • Binding providers │
                    └──────────────────────┘
```

### 2.1 Compilation Phases

| Phase | Input | Output | Spec |
|-------|-------|--------|------|
| **Parse** | `.ts` / `.js` / `.tsx` / `.jsx` source files | TypeScript AST (via `ts.createProgram`) | [01-architecture.md](./01-architecture.md) |
| **Analyze** | TypeScript AST | Annotated AST with resolved types per expression | [01-architecture.md](./01-architecture.md) |
| **Lower** | Annotated AST | TsClr-IR (a simplified, typed intermediate representation) | [01-architecture.md](./01-architecture.md), [04-ecmascript-semantics.md](./04-ecmascript-semantics.md) |
| **Emit** | TsClr-IR | `.il` text or raw CIL bytecode → .NET assembly (`.dll`) | [05-code-generation.md](./05-code-generation.md) |

### 2.2 Output Artifacts

A TsClr compilation produces:

1. **`<ProjectName>.dll`** — The compiled .NET assembly containing all user code.
2. **`<ProjectName>.runtimeconfig.json`** — Runtime configuration for `dotnet exec`.
3. A reference to **`TsClr.Runtime.dll`** — The runtime support library (distributed
   as a NuGet package).

### 2.3 Execution Model

```
dotnet exec MyApp.dll
       │
       ▼
   CLR loads MyApp.dll + TsClr.Runtime.dll
       │
       ▼
   Program.Main() — the compiler's synthesized entry point
       │
       ▼
   Creates a Bootstrapper instance
       │
       ▼
   Bootstrapper.Run():
     1. Creates Realm (global object, built-ins)
     2. Creates ModuleResolver + loads tsclr.imports.json
     3. Invokes registered plugins (OnRealmCreated)
     4. Initialises all modules in dependency order
     5. Invokes plugins (OnModulesLoaded)
       │
       ▼
   exit
```

See [14-bootstrapper-and-modules.md](./14-bootstrapper-and-modules.md) for details on
the Bootstrapper, plugin system, ModuleResolver, and import map generation.

---

## 3. Specification Index

| # | Document | Description |
|---|----------|-------------|
| 00 | [Overview](./00-overview.md) | This document |
| 01 | [Architecture](./01-architecture.md) | Compiler pipeline, IR design, phase contracts |
| 02 | [Type System](./02-type-system.md) | TS/JS → CLR type mapping, runtime type hierarchy |
| 03 | [Runtime Library](./03-runtime-library.md) | TsClr.Runtime — JSValue, prototypes, built-ins |
| 04 | [ECMAScript Semantics](./04-ecmascript-semantics.md) | How every ES2026 feature maps to CLR constructs |
| 05 | [Code Generation](./05-code-generation.md) | CIL emission patterns for each IR node |
| 06 | [Module System](./06-module-system.md) | ES modules, import/export, assembly topology |
| 07 | [CLR Interop](./07-clr-interop.md) | The `clr:` import specifier, marshaling, type projection |
| 08 | [Standard Library](./08-standard-library.md) | Built-in objects: Array, Map, Set, Promise, etc. |
| 09 | [Async & Concurrency](./09-async-concurrency.md) | Promises, async/await, event loop, workers |
| 10 | [Extensibility](./10-extensibility.md) | Binding provider SPI, Node.js compat architecture |
| 11 | [TypeScript Features](./11-typescript-features.md) | Decorators, enums, generics, namespaces, JSX |
| 12 | [Optimization](./12-optimization.md) | Type-directed optimizations, inline caching, PGO |
| 13 | [Diagnostics](./13-diagnostics.md) | Error reporting, source maps, debugging, profiling |
| 14 | [Bootstrapper & Modules](./14-bootstrapper-and-modules.md) | Bootstrapper, plugin system, ModuleResolver, import map |

---

## 4. Conformance Targets

- **ECMAScript:** ES2026 (ECMA-262 17th Edition) — all Stage 4 proposals as of 2026-03.
- **TypeScript:** Version 7.0 — all language features including decorators (stage 3),
  `using` declarations, type predicates, const type parameters, and all type-level
  computation features.
- **Test suite:** TC39 test262 is the primary conformance suite. The project SHALL
  track a pass rate and publish it. Target: 95%+ on non-Annex-B tests for v1.0.
- **.NET:** .NET 10.0 is the primary target. The runtime library SHALL NOT use
  platform-specific APIs that prevent future .NET LTS targeting.

---

## 5. Terminology

| Term | Definition |
|------|------------|
| **JSValue** | The root CLR type representing any JavaScript value at runtime |
| **TsClr-IR** | The compiler's intermediate representation — a lowered, typed AST |
| **Binding Provider** | A plugin that registers native (.NET) implementations for JS host APIs |
| **Static path** | Code path where TS types allow the compiler to emit direct CLR operations (no boxing, no dynamic dispatch) |
| **Dynamic path** | Code path requiring full JS semantics via JSValue dispatch |
| **Projection** | The process of exposing a .NET type as a JS-compatible object (or vice versa) |
| **Module record** | A compiled module's metadata: exports, imports, initialization function |
