# 06 — Module System

---

## 1. Overview

TsClr implements the ECMAScript module system (ES §16) and supports the Node.js
module resolution algorithm for compatibility with the npm ecosystem. Every source
file is treated as a module (as TypeScript does in `"module"` mode).

---

## 2. Module Specifier Resolution

### 2.1 Specifier Types

| Specifier | Example | Resolution |
|-----------|---------|------------|
| **Relative** | `"./utils"`, `"../lib/helpers"` | Resolved relative to importing file |
| **Bare** | `"lodash"`, `"express"` | Node.js module resolution (node_modules) |
| **Absolute** | `"/src/utils"` | Resolved from project root |
| **CLR** | `"clr:System.Text.Json"` | .NET assembly reference (see spec 07) |
| **Node built-in** | `"node:fs"`, `"node:path"` | Binding provider lookup (see spec 10) |
| **URL** | `"https://..."` | Not supported in v1 (error) |

### 2.2 Node.js Resolution Algorithm

For bare specifiers, TsClr follows Node.js resolution (adapted from `require.resolve`):

```
resolve("lodash", from "/project/src/index.ts"):
  1. Check package.json "imports" field (package imports / import maps)
  2. Look for /project/src/node_modules/lodash/
     → read its package.json
     → check "exports" field (conditional exports)
     → check "tsclr" condition first (pre-compiled .NET assembly)
     → then "import" condition
     → then "default"
     → fallback to "main" field
  3. If not found, walk up:
     /project/node_modules/lodash/
     /node_modules/lodash/
  4. If still not found → error
```

### 2.3 TypeScript Path Mapping

TsClr respects `tsconfig.json` path mappings:

```jsonc
{
  "compilerOptions": {
    "baseUrl": "./src",
    "paths": {
      "@/*": ["*"],
      "@utils/*": ["lib/utils/*"]
    }
  }
}
```

`import { foo } from "@/bar"` → resolves to `./src/bar.ts`.

### 2.4 File Extension Resolution

When a specifier has no extension, try in order:

1. `.ts`, `.tsx`
2. `.js`, `.jsx`
3. `.mts`, `.mjs`
4. `.cts`, `.cjs`
5. `/index.ts`, `/index.tsx`
6. `/index.js`, `/index.jsx`

---

## 3. Import / Export Compilation

### 3.1 Named Exports

```typescript
// utils.ts
export function add(a: number, b: number): number { return a + b; }
export const PI = 3.14;
```

Compiles to:
- `add` → public static method on the module class.
- `PI` → public static field with getter method (`$GetExport$PI`).

ES modules use **live bindings**: if `PI` is reassigned in the exporting module,
importers see the new value. This is implemented via getter methods rather than
direct field reads.

### 3.2 Default Export

```typescript
// app.ts
export default class App { ... }
```

The default export is an export named `"default"`:
- Method `$GetExport$default()` → returns the class constructor.

### 3.3 Re-exports

```typescript
export { foo, bar } from "./other";
export * from "./utils";
export * as ns from "./namespace";
```

Compilation:
- `export { foo, bar } from "./other"` → export getters that delegate to the
  other module's getters.
- `export * from "./utils"` → at module initialization time, enumerate all
  exports of `./utils` and register forwarding getters (excluding `default`).
- `export * as ns from "./namespace"` → export a getter that returns the
  module namespace object.

### 3.4 Import Compilation

```typescript
import { add, PI } from "./utils";
import * as utils from "./utils";
import defaultExport from "./app";
import "./side-effect-module";
```

CIL for each import style:

```
// Named import: import { add, PI } from "./utils"
// At each usage site of `add`:
call class [TsClr.Runtime]JSValue 'TsClr.Modules.src/utils'::add(...)
// At each usage site of `PI`:
call class [TsClr.Runtime]JSValue 'TsClr.Modules.src/utils'::$GetExport$PI()

// Namespace import: import * as utils from "./utils"
// Creates a module namespace object:
call class [TsClr.Runtime]JSValue
    [TsClr.Runtime]ModuleRegistry::GetNamespace(string /*moduleId*/)
stloc.s utils

// Default import: import defaultExport from "./app"
call class [TsClr.Runtime]JSValue 'TsClr.Modules.src/app'::$GetExport$default()
stloc.s defaultExport

// Side-effect import: import "./side-effect-module"
// Just ensures the module is initialized (initialization order handles this)
```

### 3.5 Dynamic Import (`import()`)

```typescript
const module = await import("./lazy-module");
```

Compiles to:

```
ldstr "./lazy-module"
call class [System.Runtime]System.Threading.Tasks.Task`1<class [TsClr.Runtime]JSValue>
    [TsClr.Runtime]DynamicImport::Import(string)
// await the task (see async spec)
// result is the module namespace object
```

For AOT compilation, the compiler generates the module class for lazy modules
too, but defers their initialization until the `import()` call.

For packages that cannot be statically resolved (truly dynamic string), the
runtime falls back to a module resolution + compilation cache.

---

## 4. Module Namespace Objects

Per ES §10.4.6, a module namespace object:
- Has `null` prototype.
- Is not extensible.
- Has a string-keyed property for each exported binding (as getters).
- `@@toStringTag` is `"Module"`.

```csharp
public class ModuleNamespace : JSObject
{
    private readonly ModuleRecord module;

    public ModuleNamespace(ModuleRecord module)
    {
        this.prototype = null;                       // no prototype
        this.extensible = false;                     // not extensible

        // Register export getters
        foreach (var (name, getter) in module.ExportGetters)
        {
            DefineOwnProperty(
                new JSString(name),
                new PropertyDescriptor
                {
                    Get = new JSNativeFunction((thisArg, args) => getter()),
                    Enumerable = true,
                    Configurable = false
                }
            );
        }

        // @@toStringTag
        DefineOwnProperty(
            JSSymbol.ToStringTag,
            new PropertyDescriptor { Value = new JSString("Module") }
        );
    }
}
```

---

## 5. Circular Imports

Circular imports are handled via the ES live binding mechanism:

```typescript
// a.ts
import { b } from "./b";
export const a = "A:" + b;

// b.ts
import { a } from "./a";
export const b = "B:" + a;
```

Initialization order (post-order DFS from entry):
1. `b.ts` initializes first. `a` is accessed via getter, but `a.ts` hasn't
   initialized yet → getter returns `undefined`.
2. `b` = `"B:undefined"`.
3. `a.ts` initializes. `b` is `"B:undefined"` → `a` = `"A:B:undefined"`.

This matches Node.js/browser ES module behavior exactly.

---

## 6. Package Compilation Strategy

### 6.1 node_modules Packages

Each npm package encountered during compilation is handled based on its
characteristics:

```
For each package in the dependency graph:
│
├── Has "tsclr" condition in "exports"?
│   └── Yes → Reference the pre-compiled .NET assembly
│             (the package author distributed a .dll)
│
├── Is a "pure" TS/JS package (no native addons)?
│   ├── Is in the "inline" list?
│   │   └── Yes → Compile directly into the main assembly
│   └── No → Compile into a satellite assembly (PackageName.dll)
│
├── Has a binding provider registered?
│   └── Yes → Use the binding provider's .NET implementation
│             (e.g., "fs" → TsClr.Node.FileSystem.dll)
│
└── Has native addons (.node files)?
    └── Error: "Package 'X' uses native Node addons which are not
               supported by TsClr. Install a TsClr-compatible
               alternative or register a binding provider."
```

### 6.2 Package Entry Point Detection

From a package's `package.json`:

```jsonc
{
  "name": "my-package",
  "exports": {
    ".": {
      "tsclr": "./dist/tsclr/index.dll",    // pre-compiled for TsClr
      "import": "./dist/esm/index.js",       // ES module entry
      "require": "./dist/cjs/index.js",      // CommonJS entry
      "types": "./dist/types/index.d.ts",    // TypeScript types
      "default": "./dist/esm/index.js"
    },
    "./utils": {
      "import": "./dist/esm/utils.js"
    }
  }
}
```

Resolution priority: `tsclr` → `import` → `default` → `main` field.

### 6.3 CommonJS Interop

Many npm packages are CommonJS. TsClr compiles CommonJS modules with these
adaptations:

| CommonJS Pattern | TsClr Handling |
|-----------------|----------------|
| `module.exports = X` | Treated as `export default X` |
| `module.exports.foo = X` | Treated as `export { foo }` |
| `exports.foo = X` | Treated as `export { foo }` |
| `require("X")` | Treated as `import * as X from "X"` (synchronous) |
| `require.resolve("X")` | Compile-time resolution → string literal |
| `__dirname`, `__filename` | Compile-time constants (or runtime via binding) |

The compiler performs static analysis of CommonJS `module.exports` patterns to
determine export shapes. For dynamic patterns it cannot analyze, it falls back
to runtime module loading.

---

## 7. `import.meta`

```typescript
import.meta.url      // file URL of the current module
import.meta.resolve  // resolve a specifier relative to this module
```

The compiler provides `import.meta` as a per-module object:

```
// Each module class has a static field:
.field public static class [TsClr.Runtime]JSObject importMeta

// Initialized during module init:
// importMeta.url = "file:///project/src/index.ts"
// importMeta.resolve = function(specifier) { ... }
```

---

## 8. Top-Level Await (ES §16.2)

Modules can use `await` at the top level:

```typescript
// data.ts
export const data = await fetch("...");
```

Top-level `await` makes the module initialization asynchronous. The module's
`$Initialize()` method returns a `Task` instead of `void`:

```
.method public hidebysig static class [System.Runtime]System.Threading.Tasks.Task
    '$Initialize'() cil managed
{
    // ... async state machine ...
}
```

The entry point awaits all module initializations:

```
call class [System.Runtime]System.Threading.Tasks.Task
    'TsClr.Modules.src/data'::$Initialize()
callvirt instance void [System.Runtime]System.Threading.Tasks.Task::Wait()
```

Modules that depend on an async module become async themselves (per the ES spec).

---

## 9. Assembly Topology for Multi-Package Projects

```
MyApp/
├── package.json (name: "my-app")
├── src/
│   ├── index.ts
│   └── utils.ts
└── node_modules/
    ├── lodash/
    ├── express/
    └── my-shared-lib/

Compilation output:
dist/
├── MyApp.dll                  ← main assembly (src/index.ts + src/utils.ts)
├── MyApp.runtimeconfig.json
├── MyApp.deps.json            ← dependency manifest
├── lodash.dll                 ← satellite assembly
├── express.dll                ← satellite assembly
├── my-shared-lib.dll          ← satellite assembly
├── TsClr.Runtime.dll          ← runtime support library
└── TsClr.Node.dll             ← Node.js compat (if enabled)
```

The `deps.json` file follows .NET conventions and lists all assembly dependencies,
enabling `dotnet exec MyApp.dll` to resolve them.

---

## 10. Package.json as Project File

TsClr uses `package.json` as its project file, augmented by `tsconfig.json` and
the optional `tsclr.config.json`:

### 10.1 Relevant package.json Fields

| Field | Usage |
|-------|-------|
| `"name"` | Assembly name (sanitized to valid .NET assembly name) |
| `"version"` | Assembly version (semver → .NET version) |
| `"main"` / `"module"` / `"exports"` | Entry module resolution |
| `"type"` | `"module"` (ESM, default) or `"commonjs"` |
| `"dependencies"` | Packages to compile |
| `"devDependencies"` | Ignored (test/build tools) |
| `"peerDependencies"` | Must be provided by consumer |
| `"scripts"` | `"tsclr:build"` and `"tsclr:prebuild"` hooks |
| `"tsclr"` | Inline TsClr configuration (alternative to tsclr.config.json) |

### 10.2 Example package.json

```jsonc
{
  "name": "my-app",
  "version": "1.0.0",
  "type": "module",
  "main": "./src/index.ts",
  "scripts": {
    "build": "tsclr build",
    "start": "tsclr run",
    "dev": "tsclr watch --run"
  },
  "dependencies": {
    "lodash": "^4.17.0"
  },
  "tsclr": {
    "target": "net10.0",
    "outputType": "exe",
    "bindingProviders": ["TsClr.Node"]
  }
}
```
