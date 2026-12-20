# 01 — Compiler Architecture

---

## 1. Compilation Modes

TsClr supports two primary compilation modes:

### 1.1 Project Mode (Primary)

The compiler starts from a **`package.json`** file — the same entry point as any Node.js
project. This is the primary compilation mode and the one most users will interact with.

```bash
# Compile a Node project to a .NET assembly
tsclr build                          # uses ./package.json
tsclr build --project ./my-app       # uses ./my-app/package.json
tsclr build --project ./my-app --output ./dist

# Compile and run
tsclr run                            # build + dotnet exec
tsclr run ./my-app
```

**Project discovery:**

```
package.json          ← entry point; "main", "module", "exports" determine the module graph root
├── tsconfig.json     ← TypeScript configuration (compiler options, paths, etc.)
├── src/
│   ├── index.ts      ← main module
│   ├── utils.ts
│   └── ...
├── node_modules/     ← dependencies (resolved per normal Node resolution)
│   ├── lodash/
│   └── express/
└── tsclr.config.json ← optional TsClr-specific configuration
```

**Resolution order for entry module:**

1. `package.json` → `"exports"."."` (if present, prefer `"tsclr"` or `"import"` condition)
2. `package.json` → `"main"` field
3. `package.json` → `"module"` field
4. `./src/index.ts` → `./src/index.js` → `./index.ts` → `./index.js`

**Dependency handling:**

| Dependency type | Behavior |
|----------------|----------|
| Local `.ts`/`.js` files | Compiled into the output assembly |
| `node_modules` packages with TS/JS | Compiled as satellite assemblies or inlined |
| `node_modules` packages with `"tsclr"` exports condition | Uses pre-compiled .NET assembly |
| Native Node addons (`.node`) | Error — must provide TsClr binding alternative |
| `clr:*` imports | Resolved to .NET assembly references |

### 1.2 Single-File Mode

For scripts and quick experimentation:

```bash
tsclr run script.ts
tsclr build script.ts --output ./dist
```

### 1.3 Library Mode

Produces a .NET class library (`.dll` without entry point) suitable for consumption
from C#/F# or other TsClr projects:

```bash
tsclr build --library
```

The `package.json` `"exports"` field determines the public API surface. Exported
types and functions receive `public` CIL visibility; non-exported internals receive
`internal` visibility.

---

## 2. tsclr.config.json

Optional project-level configuration:

```jsonc
{
  // Compilation target
  "target": "net11.0",               // Target framework moniker

  // Output
  "outputDir": "./dist",             // Output directory
  "assemblyName": "MyApp",           // Assembly name (default: package.json name)
  "outputType": "exe",               // "exe" | "library"

  // Runtime behavior
  "runtime": {
    "strictMode": true,              // Force ES strict mode globally
    "eventLoop": "dotnet",           // "dotnet" (Task-based) | "libuv" (Node compat)
    "gcPressure": "balanced"         // "low" | "balanced" | "throughput"
  },

  // Dependency compilation
  "dependencies": {
    "inline": ["lodash"],            // Inline these packages into the main assembly
    "external": ["clr:*"],           // These are external assembly references
    "ignore": ["dev-only-pkg"],      // Skip these entirely
    "nativeBindings": {              // Map native Node modules to .NET implementations
      "fs": "TsClr.Node.FileSystem",
      "path": "TsClr.Node.Path",
      "http": "TsClr.Node.Http"
    }
  },

  // Optimization
  "optimization": {
    "level": "release",              // "debug" | "release" | "size"
    "treeShake": true,               // Dead code elimination
    "inlineThreshold": 32            // Max IL bytes for inlining candidates
  },

  // Binding providers (extensibility)
  "bindingProviders": [
    "TsClr.Node",                    // Node.js API compatibility provider
    "TsClr.Browser"                  // Browser API stubs (for isomorphic code)
  ],

  // Interop
  "clrReferences": [                 // Additional .NET assembly references
    "System.Text.Json",
    "Microsoft.Extensions.Logging"
  ]
}
```

---

## 3. Compiler Pipeline — Detailed

```
                    ┌─────────────────────────────┐
                    │     1. PROJECT RESOLUTION    │
                    │                             │
                    │  Read package.json          │
                    │  Resolve tsconfig.json      │
                    │  Discover module graph root  │
                    │  Load tsclr.config.json     │
                    └──────────────┬──────────────┘
                                   │
                    ┌──────────────▼──────────────┐
                    │     2. MODULE DISCOVERY      │
                    │                             │
                    │  Walk imports recursively   │
                    │  Resolve specifiers:        │
                    │    - relative → local file  │
                    │    - bare → node_modules    │
                    │    - clr: → .NET assembly   │
                    │  Build module dependency    │
                    │  graph (DAG)                │
                    └──────────────┬──────────────┘
                                   │
                    ┌──────────────▼──────────────┐
                    │     3. PARSE & TYPE-CHECK    │
                    │                             │
                    │  createSourceFile per file, │
                    │  types of the whole graph   │
                    │                             │
                    │  Collect per-node type info │
                    │  from TypeScript 7          │
                    │                             │
                    │  Report diagnostics         │
                    └──────────────┬──────────────┘
                                   │
                    ┌──────────────▼──────────────┐
                    │     4. IR LOWERING           │
                    │                             │
                    │  Per-module AST → TsClr-IR  │
                    │                             │
                    │  Desugaring passes:         │
                    │    a. TS → ES (strip types, │
                    │       lower enums, ns, etc) │
                    │    b. ES2026 → ES-core      │
                    │       (desugar syntax to    │
                    │       primitive operations) │
                    │    c. Closure analysis       │
                    │    d. Type specialization   │
                    │       (where types allow)   │
                    └──────────────┬──────────────┘
                                   │
                    ┌──────────────▼──────────────┐
                    │     5. ASSEMBLY PLANNING     │
                    │                             │
                    │  Decide assembly topology:  │
                    │    - Which modules → which  │
                    │      assemblies             │
                    │    - Satellite assembly     │
                    │      boundaries             │
                    │    - Public API surface     │
                    │  Generate type/method       │
                    │  signatures for all         │
                    │  emitted types              │
                    └──────────────┬──────────────┘
                                   │
                    ┌──────────────▼──────────────┐
                    │     6. CIL EMISSION          │
                    │                             │
                    │  Walk TsClr-IR per module   │
                    │  Emit CIL for each:        │
                    │    - Module → static class  │
                    │    - Function → method      │
                    │    - Class → CLR class      │
                    │    - Closure → nested class │
                    │  Produce .il text or direct │
                    │  PE binary                  │
                    └──────────────┬──────────────┘
                                   │
                    ┌──────────────▼──────────────┐
                    │     7. ASSEMBLY              │
                    │                             │
                    │  ilasm (via Sdk.IL) or      │
                    │  direct PE writer           │
                    │                             │
                    │  Link runtime references    │
                    │  Produce final .dll + deps  │
                    │  Generate runtimeconfig     │
                    └─────────────────────────────┘
```

---

## 4. TsClr Intermediate Representation (TsClr-IR)

The IR is a lowered, explicitly-typed representation that sits between the TypeScript AST
and CIL emission. Its purpose is to:

1. Make all implicit operations explicit (coercions, prototype lookups, `this` binding).
2. Annotate each expression with its **emission strategy** (static or dynamic).
3. Normalize control flow (desugar `for..of`, `for..in`, destructuring, etc.).
4. Provide a stable contract between the lowering and emission phases.

### 4.1 IR Node Categories

```typescript
// === Declarations ===
interface IRModule {
  kind: "Module";
  name: string;                    // Fully qualified module ID
  imports: IRImport[];
  exports: IRExport[];
  body: IRStatement[];
  closureEnv: IRClosureEnv | null; // Module-level captured variables
  sourceFile: string;
}

interface IRImport {
  kind: "Import";
  source: IRModuleSpecifier;       // { type: "relative"|"bare"|"clr", path: string }
  bindings: IRImportBinding[];     // { local: string, imported: string | "*" | "default" }
}

interface IRExport {
  kind: "Export";
  bindings: IRExportBinding[];     // { local: string, exported: string }
  isDefault: boolean;
}

// === Statements ===
type IRStatement =
  | IRVarDecl
  | IRFunctionDecl
  | IRClassDecl
  | IRExpressionStmt
  | IRReturn
  | IRIf
  | IRWhile
  | IRDoWhile
  | IRFor
  | IRForIn
  | IRForOf
  | IRSwitch
  | IRTryCatchFinally
  | IRThrow
  | IRBlock
  | IRLabel
  | IRBreak
  | IRContinue
  | IRUsing              // TC39 explicit resource management
  | IRDebugger;

// === Expressions ===
type IRExpression =
  | IRLiteral            // string, number, bigint, boolean, null, undefined, regex
  | IRIdentifier         // with resolved binding (local, closure, global, module)
  | IRBinaryOp           // with explicit coercion nodes if needed
  | IRUnaryOp
  | IRCall               // with resolved dispatch strategy
  | IRNew
  | IRPropertyAccess     // with resolved strategy (static field, dynamic lookup, etc.)
  | IRElementAccess      // computed property access
  | IRAssignment
  | IRConditional        // ternary
  | IRLogical            // &&, ||, ??
  | IRObjectLiteral
  | IRArrayLiteral
  | IRFunction           // arrow or function expression
  | IRClass              // class expression
  | IRTemplateLiteral
  | IRTaggedTemplate
  | IRSpread
  | IRYield
  | IRAwait
  | IRTypeCoercion       // explicit ToNumber, ToString, ToBoolean, etc.
  | IRBoxing             // JSValue boxing for values entering dynamic paths
  | IRUnboxing           // JSValue unboxing for values entering static paths
  | IRClrCall            // direct CLR method invocation (from clr: imports)
  | IRClrPropertyAccess; // direct CLR property/field access

// === Emission Strategy Annotation ===
interface EmissionStrategy {
  mode: "static" | "dynamic";
  clrType: string;                 // The CLR type this expression evaluates to
  jsType?: string;                 // The TypeScript type (for diagnostics)
  needsBoxing?: boolean;           // Whether result needs boxing to JSValue
}
```

### 4.2 Emission Strategy Examples

```typescript
// Source:
const x: number = 42;
const y: number = x + 1;

// IR (static path — TS types guarantee numeric):
IRVarDecl { name: "x", strategy: { mode: "static", clrType: "int32" },
  init: IRLiteral { value: 42, strategy: { mode: "static", clrType: "int32" } }
}
IRVarDecl { name: "y", strategy: { mode: "static", clrType: "int32" },
  init: IRBinaryOp { op: "+",
    left: IRIdentifier { name: "x", strategy: { mode: "static", clrType: "int32" } },
    right: IRLiteral { value: 1, strategy: { mode: "static", clrType: "int32" } },
    strategy: { mode: "static", clrType: "int32" }
  }
}

// Source:
let val: any = getUnknown();
console.log(val + 1);             // Could be string concat or numeric add!

// IR (dynamic path — type is `any`):
IRVarDecl { name: "val", strategy: { mode: "dynamic", clrType: "JSValue" },
  init: IRCall { strategy: { mode: "dynamic", clrType: "JSValue" }, ... }
}
IRExpressionStmt {
  expr: IRCall {
    target: "console.log",
    args: [
      IRBinaryOp { op: "+",
        left: IRIdentifier { name: "val", strategy: { mode: "dynamic", clrType: "JSValue" } },
        right: IRBoxing { inner: IRLiteral { value: 1 }, strategy: { mode: "dynamic", clrType: "JSValue" } },
        strategy: { mode: "dynamic", clrType: "JSValue" }  // must use JSValue.Add()
      }
    ]
  }
}
```

### 4.3 Lowering Passes

Lowering occurs as a sequence of tree-rewriting passes:

| Pass | Responsibility | Example |
|------|---------------|---------|
| **TS erasure** | Remove type annotations, lower TS-specific syntax | `enum Color { R, G, B }` → object literal + const assignments |
| **Decorator application** | Rewrite decorators to function calls per TC39 spec | `@log class Foo {}` → `Foo = log(Foo, context)` |
| **Destructuring** | Lower destructuring to element/property accesses | `const {a, b} = obj` → `const a = obj.a; const b = obj.b;` |
| **Iteration protocol** | Lower `for..of` to iterator protocol calls | `for (const x of arr)` → `Symbol.iterator` protocol |
| **Optional chaining** | Lower `?.` to conditional property access | `a?.b?.c` → nested null checks |
| **Nullish coalescing** | Lower `??` to null/undefined checks | `a ?? b` → `a !== null && a !== undefined ? a : b` |
| **Spread/rest** | Lower spread to `Array.from` / rest to array slice | `f(...args)` → apply pattern |
| **Template literals** | Lower to string concatenation | `` `Hello ${name}` `` → `"Hello " + String(name)` |
| **Async/await** | Lower to state machine (see spec 09) | `async function f()` → state machine class |
| **Generator** | Lower to state machine | `function* g()` → state machine class |
| **Class fields** | Lower public/private fields to constructor assignments | `class Foo { x = 1 }` → constructor init |
| **Private names** | Lower `#private` to WeakMap or CLR private fields | `this.#x` → internal field access |
| **Using declarations** | Lower to try/finally with `[Symbol.dispose]()` | `using x = open()` → try/finally |
| **Closure analysis** | Identify captured variables, create closure environment records | Free variable analysis per function scope |
| **Type specialization** | Annotate emission strategy per expression | Use TS type info to determine static vs. dynamic path |

---

## 5. Module Graph Topology & Assembly Layout

### 5.1 Single Assembly (default for applications)

By default, all project-local modules compile into a single assembly:

```
package.json (name: "my-app")
├── src/index.ts      ─┐
├── src/utils.ts       │── all compile into → MyApp.dll
├── src/models.ts     ─┘
└── node_modules/
    ├── lodash/       ──── compiles into → lodash.dll (satellite)
    └── express/      ──── compiles into → express.dll (satellite)
```

### 5.2 Per-Package Assemblies (for libraries / dependencies)

Each npm package becomes a separate .NET assembly:

```
MyApp.dll
├── references → lodash.dll
├── references → express.dll
├── references → TsClr.Runtime.dll
└── references → TsClr.Node.dll (if Node compat enabled)
```

### 5.3 Inlined Dependencies

Small utility packages can be inlined via `tsclr.config.json`:

```jsonc
{
  "dependencies": {
    "inline": ["lodash", "ramda"]   // Compiled directly into MyApp.dll
  }
}
```

---

## 6. Compiler Infrastructure

### 6.1 The Compiler as a .NET Tool / npm Package

The compiler itself is a TypeScript/Node application (for bootstrapping) that:

1. Parses with the TypeScript 5 compiler API and asks TypeScript 7 for the types (`compiler/native-types.ts`).
2. Performs lowering and IR construction in TypeScript.
3. Emits CIL text (`.il`) or, in future, directly writes PE binaries.
4. Invokes `dotnet build` (via the `Microsoft.NET.Sdk.IL` SDK) for assembly.

Eventually, the compiler self-hosts: TsClr compiles itself to .NET, at which point
it runs on the CLR natively.

### 6.2 Incremental Compilation

The compiler caches:

- Per-module TsClr-IR (keyed by content hash).
- Assembly-level metadata (type signatures, exports).
- Dependency graph edges.

On rebuild, only modules whose source or transitive dependencies changed are
re-lowered and re-emitted.

### 6.3 Watch Mode

```bash
tsclr watch                  # Watch package.json project
tsclr watch --run            # Watch + re-run on changes
```

Uses `fs.watch` (or libuv via Node) on the module graph.

---

## 7. Error Model

Compilation errors are categorized into:

| Category | Source | Example |
|----------|--------|---------|
| **TS diagnostic** | TypeScript type-checker | Type 'string' is not assignable to type 'number' |
| **TsClr lowering error** | IR construction | Unsupported: `with` statement (strict mode only) |
| **TsClr emission error** | CIL generation | Internal: failed to resolve CLR method signature |
| **Assembly error** | ilasm | IL verification error in method X |
| **Interop error** | CLR resolution | Cannot resolve type 'System.Foo' in clr: import |

All errors include:
- Source file path and line/column.
- Error code (e.g., `TSCLR1001`).
- Human-readable message.
- Related TypeScript diagnostic (if applicable).
