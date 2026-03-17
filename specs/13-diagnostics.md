# 13 — Diagnostics, Debugging & Source Maps

---

## 1. Overview

TsClr provides comprehensive diagnostic capabilities:

1. **Compile-time diagnostics** — Errors and warnings during compilation.
2. **Runtime error reporting** — JavaScript-style stack traces mapping back to TS source.
3. **Source maps** — IL ↔ TypeScript source mapping for debugger integration.
4. **Profiling support** — Integration with .NET profiling tools.

---

## 2. Compile-Time Diagnostics

### 2.1 Error Codes

TsClr errors use a `TSCLR` prefix followed by a 4-digit number:

| Range | Category | Examples |
|-------|----------|---------|
| TSCLR1000–1999 | Parsing / Syntax | `TSCLR1001: with statement not allowed in strict mode` |
| TSCLR2000–2999 | Type System / Lowering | `TSCLR2001: Cannot compile 'eval' in scope with optimized variables` |
| TSCLR3000–3999 | Module Resolution | `TSCLR3001: Cannot resolve module specifier 'X'` |
| TSCLR4000–4999 | CLR Interop | `TSCLR4001: Cannot resolve type 'X' in assembly 'Y'` |
| TSCLR5000–5999 | CIL Emission | `TSCLR5001: Internal error: failed to emit method body for 'X'` |
| TSCLR6000–6999 | Assembly / Build | `TSCLR6001: ilasm failed with exit code N` |
| TSCLR7000–7999 | Binding Provider | `TSCLR7001: Provider 'X' failed to initialize` |
| TSCLR8000–8999 | Configuration | `TSCLR8001: Invalid tsclr.config.json` |

TypeScript's own diagnostics (TS1001, TS2322, etc.) are passed through directly
from the TypeScript compiler API.

### 2.2 Diagnostic Format

```
src/index.ts:15:3 - error TSCLR3001: Cannot resolve module specifier 'nonexistent-package'

15   import { foo } from "nonexistent-package";
     ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~

  Related: package.json does not list 'nonexistent-package' in dependencies.
```

### 2.3 Warnings

| Code | Warning | Condition |
|------|---------|-----------|
| TSCLR2100 | Dynamic path fallback | Expression typed as `any` in performance-critical context |
| TSCLR2101 | Eval usage | `eval()` detected — forces closure variable promotion |
| TSCLR2102 | `arguments` in sloppy mode | Causes parameter aliasing overhead |
| TSCLR3100 | CommonJS pattern | Dynamic `require()` pattern cannot be statically analyzed |
| TSCLR4100 | CLR type mismatch | Potential data loss in numeric conversion |
| TSCLR7100 | Native addon blocked | Package uses native Node addon |

---

## 3. Runtime Stack Traces

### 3.1 JavaScript-Style Stack Traces

When a JavaScript error occurs at runtime, the stack trace should show TypeScript
source locations, not CIL method names:

```
TypeError: Cannot read properties of undefined (reading 'name')
    at getUserName (src/utils.ts:42:15)
    at processUser (src/handlers.ts:18:10)
    at main (src/index.ts:7:3)
```

### 3.2 Implementation

The `JSException` class captures the .NET stack trace and transforms it:

```csharp
public class StackTraceFormatter
{
    private readonly SourceMapCollection sourceMaps;

    public string FormatJSStackTrace(Exception ex)
    {
        var frames = new StackTrace(ex, fNeedFileInfo: true).GetFrames();
        var jsFrames = new List<string>();

        foreach (var frame in frames)
        {
            var method = frame.GetMethod();
            if (method == null) continue;

            // Skip TsClr runtime internals
            if (IsRuntimeInternal(method)) continue;

            var sourceInfo = sourceMaps.Resolve(
                method.DeclaringType?.FullName,
                method.Name,
                frame.GetILOffset()
            );

            if (sourceInfo != null)
            {
                jsFrames.Add($"    at {sourceInfo.FunctionName} " +
                    $"({sourceInfo.FileName}:{sourceInfo.Line}:{sourceInfo.Column})");
            }
            else
            {
                jsFrames.Add($"    at {method.Name} (<compiled>)");
            }
        }

        return string.Join("\n", jsFrames);
    }
}
```

### 3.3 Error.stack Property

The `JSError` object's `stack` property returns the formatted stack trace:

```typescript
try {
    throw new Error("something went wrong");
} catch (e) {
    console.log(e.stack);
}
// Output:
// Error: something went wrong
//     at <anonymous> (src/index.ts:2:11)
```

---

## 4. Source Maps (IL ↔ TypeScript)

### 4.1 PDB Files

The compiler generates `.pdb` (Program Database) files alongside assemblies.
These contain sequence point mappings from CIL offsets to TypeScript source
locations.

The `.il` emitter includes `.line` directives that ilasm converts to PDB entries:

```
// Before each statement's CIL:
.line 42,42 : 5,30 '/absolute/path/to/src/index.ts'
ldstr "hello"
call void [System.Console]System.Console::WriteLine(string)
```

### 4.2 Portable PDB Format

TsClr uses the .NET Portable PDB format, which is cross-platform and supported
by all modern .NET debuggers. The PDB contains:

- **Sequence points:** CIL offset → source file + line + column.
- **Local variable scopes:** Which CIL ranges correspond to which TS variable scopes.
- **Source documents:** References to `.ts` source files (embedded or by path).

### 4.3 Source Embedding

In debug mode, TypeScript source files can be embedded directly in the PDB:

```
// In .ilproj:
<PropertyGroup>
    <EmbedAllSources>true</EmbedAllSources>
</PropertyGroup>
```

This allows debugging even when original source files aren't available.

### 4.4 Source Link

For library authors, Source Link can be configured to point to source repositories:

```jsonc
// tsclr.config.json
{
  "sourceLink": {
    "repository": "https://github.com/user/repo",
    "commit": "auto"   // Uses current git commit
  }
}
```

---

## 5. Debugger Integration

### 5.1 VS Code / Visual Studio

With proper PDB generation, standard .NET debuggers can step through TypeScript
source code. The debugging experience includes:

- **Breakpoints** on TypeScript source lines.
- **Step over / step into / step out** following TypeScript control flow.
- **Variable inspection** showing TypeScript variable names and values.
- **Watch expressions** evaluated in the current scope.
- **Call stack** showing TypeScript function names and source locations.

### 5.2 launch.json Configuration

```jsonc
{
    "type": "coreclr",
    "request": "launch",
    "name": "Debug TsClr App",
    "program": "${workspaceFolder}/dist/MyApp.dll",
    "cwd": "${workspaceFolder}",
    "sourceFileMap": {
        "/src": "${workspaceFolder}/src"
    }
}
```

### 5.3 `debugger` Statement

The TypeScript `debugger` statement compiles to:

```
call void [System.Diagnostics]System.Diagnostics.Debugger::Break()
```

This triggers a breakpoint when a debugger is attached.

---

## 6. Profiling

### 6.1 .NET Profiling Tools

TsClr-compiled code is fully compatible with .NET profiling tools:

- **dotnet-trace** — Collect runtime traces.
- **dotnet-counters** — Monitor runtime metrics.
- **dotnet-dump** — Analyze crash dumps.
- **PerfView** — Detailed performance analysis.
- **JetBrains dotTrace** — Commercial profiler.

### 6.2 EventSource Integration

The TsClr runtime includes an `EventSource` for structured logging:

```csharp
[EventSource(Name = "TsClr.Runtime")]
public class TsClrEventSource : EventSource
{
    [Event(1, Level = EventLevel.Informational)]
    public void ModuleLoaded(string moduleId, long durationMs) { ... }

    [Event(2, Level = EventLevel.Warning)]
    public void DynamicPathFallback(string methodName, string reason) { ... }

    [Event(3, Level = EventLevel.Informational)]
    public void GarbageCollected(int generation, long durationMs) { ... }

    [Event(4, Level = EventLevel.Verbose)]
    public void InlineCacheHit(string site, string shape) { ... }

    [Event(5, Level = EventLevel.Verbose)]
    public void InlineCacheMiss(string site, string expectedShape, string actualShape) { ... }
}
```

### 6.3 Performance Counters

The runtime exposes custom metrics:

| Counter | Description |
|---------|-------------|
| `tsclr.jsvalue.allocations` | Number of JSValue objects allocated |
| `tsclr.ic.hits` | Inline cache hits |
| `tsclr.ic.misses` | Inline cache misses |
| `tsclr.modules.loaded` | Number of modules loaded |
| `tsclr.event-loop.microtasks` | Microtasks processed |
| `tsclr.event-loop.lag-ms` | Event loop lag |
| `tsclr.gc.collections` | GC collections triggered |
| `tsclr.promises.pending` | Currently pending promises |

---

## 7. Runtime Diagnostics Mode

```bash
tsclr run --diagnostics
```

Enables verbose runtime logging:
- Module loading order and timing.
- Dynamic path fallback instances (for optimization opportunities).
- Inline cache effectiveness.
- Event loop statistics.
- Memory allocation pressure.

Output format:

```
[TsClr] Module 'src/index' loaded in 2ms
[TsClr] Module 'lodash' loaded in 15ms (132 exports)
[TsClr] Dynamic path: getUser().name (src/handlers.ts:42) — type 'any'
[TsClr] IC miss: obj.x at src/utils.ts:18 — shape mismatch (3 shapes seen)
[TsClr] Event loop: 1,247 microtasks, 43 macrotasks, 0ms max lag
[TsClr] JSValue allocations: 45,231 (12.4 MB)
```

---

## 8. Build Telemetry

The compiler reports build statistics:

```
[TsClr] Build complete:
  Modules compiled:    47
  Assembly size:       284 KB
  Static path:         72% of expressions
  Dynamic path:        28% of expressions
  Tree-shaken:         12 modules, 89 functions
  Compile time:        1.3s (parse: 0.4s, lower: 0.3s, emit: 0.2s, ilasm: 0.4s)
  Warnings:            3 (2x TSCLR2100, 1x TSCLR3100)
```
