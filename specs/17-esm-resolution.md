# ESM Module Resolution

TsClr follows the Node.js ESM resolution algorithm as specified in https://nodejs.org/api/esm.html.

## Strategy

**ESM is the primary module format.** CJS is a legacy fallback for packages that don't provide ESM entry points.

### Detection Priority

When resolving an npm package:

1. Check `package.json` `"exports"` field (conditional exports) — preferred
2. Check `package.json` `"module"` field — ESM entry
3. Check `package.json` `"main"` field — CJS fallback
4. Default to `index.js`

### File Format Detection

| Extension | Format |
|-----------|--------|
| `.mjs` | ESM |
| `.cjs` | CJS |
| `.js` | Check `package.json` `"type"` field: `"module"` → ESM, `"commonjs"` → CJS |
| `.json` | JSON (wrapped as `module.exports = <data>`) |

## Specifier Resolution

For `import X from 'specifier'`:

1. **Relative** (`./`, `../`, `/`) → resolve against importing file's directory
2. **Node built-in** (`node:fs`, `fs`) → runtime module
3. **Bare specifier** (`hono`, `@hono/node-server`) → walk `node_modules`
4. **Package subpath** (`hono/jsx`) → resolve via `"exports"` field

### Package.json "exports" Field

The `"exports"` field controls subpath resolution:

```json
{
  "exports": {
    ".": { "import": "./dist/index.js", "require": "./dist/cjs/index.js" },
    "./jsx": { "import": "./dist/jsx/index.js" }
  }
}
```

Resolution:
1. Match subpath against exports keys
2. Apply conditions: `["import", "node", "default"]` for ESM
3. Return the resolved file path

### Conditional Exports

Conditions checked in order:
1. `"import"` — ESM imports
2. `"node"` — Node.js-specific
3. `"default"` — universal fallback

## Multi-File ESM Compilation

When compiling an ESM package with multiple files:

1. Collect all files by following `import` statements from the entry point
2. Each file becomes a separate module class: `{PackageName}.{RelativePath}`
3. Cross-module imports resolve to `$GetExport$` calls on the target class
4. Initialization order: dependencies first, entry module last

### Module Class Naming

| File Path | Class Name |
|-----------|------------|
| `dist/index.js` | `hono.index` |
| `dist/hono-base.js` | `hono.hono-base` |
| `dist/router/index.js` | `hono.router.index` |

Common build directories (`dist`, `src`, `cjs`, `esm`, `lib`) are stripped from paths.

### Cross-Module References

When module A imports from module B:
```js
// A.js
import { Foo } from './B.js'
```

The emitter generates:
```il
call JSValue 'package.B'::$GetExport$Foo()
```

The `$GetExport$` method on module B reads the exported variable's static field.

### Export Detection

For ESM modules, exports are detected from:
- `export { name }` → `exports.name = name`
- `export default X` → `module.exports = exports.default = X`
- `export const name = value` → `const name = exports.name = value`
- `export function name()` → detected as named export

## ESM ↔ CJS Interoperability

### ESM importing CJS
- `import pkg from 'cjs-package'` → `module.exports` as default export
- `import { named } from 'cjs-package'` → detected via static analysis of CJS source

### CJS importing ESM
- `require('esm-package')` → supported via synchronous loading
- Named exports from ESM are accessible as properties on the require result

## Implementation Notes

### Runtime Resolution

The `ModuleResolver` handles runtime `require()` calls:
1. Apply import map from `tsclr.imports.json`
2. Check native modules (Node.js built-ins)
3. Check compiled npm package DLLs
4. Fall back to `ResolveExternalAssembly`

### Compile-Time Resolution

The compiler handles `import` statements:
1. TypeScript compiler resolves specifiers to file paths
2. IR lowerer creates import bindings
3. Emitter resolves bindings to IL class references via `moduleNameLookup`
