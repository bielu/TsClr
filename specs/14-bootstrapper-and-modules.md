# 14 — Bootstrapper & Module Resolution

---

## 1. Bootstrapper

### 1.1 Overview

Every compiled TsClr program runs through a **`Bootstrapper`** class in the runtime
project. The bootstrapper is the single entry point for all program execution. It:

1. Initialises the Realm (global environment, built-in objects).
2. Loads and applies **plugins** (extensibility hooks).
3. Resolves the module graph via the **ModuleResolver**.
4. Executes the entry module.
5. Runs any post-execution hooks (event loop draining, cleanup).

The generated `Main()` method does NOT directly initialise modules. Instead, it
creates a `Bootstrapper`, configures it, and calls `Run()`:

```csharp
// Generated entry point:
public static void Main(string[] args)
{
    var bootstrapper = new Bootstrapper();
    bootstrapper.Main(
        args,
        entryModule: typeof(TsClr.Modules.index),  // compiled entry module class
        config: TsClrConfig.Load()                   // import map + settings
    );
}
```

### 1.2 Bootstrapper API

```csharp
public class Bootstrapper
{
    public Realm Realm { get; private set; }
    public ModuleResolver ModuleResolver { get; private set; }
    public List<IBootstrapPlugin> Plugins { get; } = new();

    /// <summary>
    /// Register a plugin before calling Run().
    /// Plugins can modify the Realm, register globals, intercept module resolution, etc.
    /// </summary>
    public void Use(IBootstrapPlugin plugin) => Plugins.Add(plugin);

    /// <summary>
    /// Main execution entry point.
    /// </summary>
    public void Main(string[] args, Type entryModule, TsClrConfig? config = null);
}
```

### 1.3 Plugin System

Plugins implement `IBootstrapPlugin`:

```csharp
public interface IBootstrapPlugin
{
    /// <summary>
    /// Called after the Realm is created but before any modules are loaded.
    /// Use this to register globals, modify prototypes, add binding providers, etc.
    /// </summary>
    void OnRealmCreated(Realm realm, Bootstrapper bootstrapper);

    /// <summary>
    /// Called after all modules have been initialised.
    /// Use this for post-initialisation setup.
    /// </summary>
    void OnModulesLoaded(Realm realm, Bootstrapper bootstrapper) { }
}
```

Example plugin (Node.js compatibility):

```csharp
public class NodeCompatPlugin : IBootstrapPlugin
{
    public void OnRealmCreated(Realm realm, Bootstrapper bootstrapper)
    {
        // Register Node built-in modules with the module resolver
        bootstrapper.ModuleResolver.RegisterNativeModule("fs", new FsModule());
        bootstrapper.ModuleResolver.RegisterNativeModule("path", new PathModule());

        // Add Node globals
        realm.GlobalObject.Set(new JSString("process"), CreateProcessObject());
        realm.GlobalObject.Set(new JSString("Buffer"), CreateBufferConstructor());
    }
}
```

---

## 2. Module Resolution

### 2.1 Overview

Module resolution is handled entirely in C# by the **`ModuleResolver`** class in the
runtime project. When compiled TypeScript code executes an `import`, the emitted CIL
calls into the ModuleResolver rather than directly referencing static classes.

This gives C# code full control over:
- How import specifiers are resolved.
- Which compiled assemblies are loaded for dependencies.
- How native (C#) module bindings are provided.
- How the import map is applied.

### 2.2 Import Map (`tsclr.imports.json`)

At compile time, the compiler generates a **`tsclr.imports.json`** file alongside the
output assembly. This file contains a resolved import map derived from the project's
`package.json`:

```jsonc
// Original package.json:
{
  "dependencies": {
    "lodash": "^4.17.0",
    "express": "^4.18.0"
  }
}

// Generated tsclr.imports.json:
{
  "imports": {
    "lodash": "clr:Lodash.dll",
    "express": "clr:Express.dll",
    "fs": "native:TsClr.Node.FileSystem",
    "path": "native:TsClr.Node.Path",
    "./utils": "internal:TsClr.Modules.utils"
  },
  "assembly": "MyApp",
  "entryModule": "TsClr.Modules.index",
  "modules": [
    { "name": "index", "class": "TsClr.Modules.index", "source": "src/index.ts" },
    { "name": "utils", "class": "TsClr.Modules.utils", "source": "src/utils.ts" }
  ]
}
```

Specifier prefixes:
- `clr:` — compiled .NET assembly (compiled npm package)
- `native:` — C# binding provider module (e.g., Node.js compat)
- `internal:` — module within the same assembly

### 2.3 ModuleResolver API

```csharp
public class ModuleResolver
{
    /// <summary>
    /// Resolve an import specifier to a module namespace object.
    /// Called by compiled import statements at runtime.
    /// </summary>
    public JSValue Resolve(string specifier, string fromModule);

    /// <summary>
    /// Register a compiled module class (called during bootstrapping).
    /// </summary>
    public void RegisterCompiledModule(string specifier, ICompiledModule module);

    /// <summary>
    /// Register a native (C#) module implementation.
    /// </summary>
    public void RegisterNativeModule(string specifier, JSValue moduleNamespace);

    /// <summary>
    /// Load import map from tsclr.imports.json.
    /// </summary>
    public void LoadImportMap(TsClrConfig config);
}
```

### 2.4 Compiled Module Interface

Each compiled module class implements `ICompiledModule`:

```csharp
public interface ICompiledModule
{
    /// <summary>
    /// Initialise the module (run top-level code). Called once.
    /// </summary>
    void Initialize();

    /// <summary>
    /// Get a named export value.
    /// </summary>
    JSValue GetExport(string name);

    /// <summary>
    /// Get all export names.
    /// </summary>
    string[] GetExportNames();
}
```

### 2.5 How Imports Work at Runtime

When compiled code does `import { add } from "./utils"`:

```
1. Emitted CIL calls: ModuleResolver.Resolve("./utils", "index")
2. ModuleResolver checks its import map:
   - "./utils" → "internal:TsClr.Modules.utils"
3. ModuleResolver finds the registered compiled module for "utils"
4. Ensures it's initialised (calls Initialize() if needed)
5. Returns the module namespace (or specific export via GetExport)
```

For external packages: `import _ from "lodash"`:

```
1. Emitted CIL calls: ModuleResolver.Resolve("lodash", "index")
2. ModuleResolver checks import map:
   - "lodash" → "clr:Lodash.dll"
3. ModuleResolver loads the assembly and finds its entry module
4. Returns the module namespace
```

---

## 3. Configuration (`TsClrConfig`)

```csharp
public class TsClrConfig
{
    public Dictionary<string, string> Imports { get; set; } = new();
    public string Assembly { get; set; } = "";
    public string EntryModule { get; set; } = "";
    public List<ModuleInfo> Modules { get; set; } = new();

    public static TsClrConfig Load(string? path = null);
}

public class ModuleInfo
{
    public string Name { get; set; } = "";
    public string ClassName { get; set; } = "";
    public string Source { get; set; } = "";
}
```

---

## 4. Execution Flow

```
dotnet exec MyApp.dll
    │
    ▼
Main(args)
    │
    ├── new Bootstrapper()
    ├── bootstrapper.Use(new NodeCompatPlugin())   // if configured
    │
    ├── bootstrapper.Run(args, entryModule, config)
    │       │
    │       ├── 1. Create Realm
    │       ├── 2. Create ModuleResolver
    │       ├── 3. Load import map from tsclr.imports.json
    │       ├── 4. Register all compiled modules
    │       ├── 5. Call plugin.OnRealmCreated() for each plugin
    │       ├── 6. Initialise entry module (triggers dependency chain)
    │       ├── 7. Call plugin.OnModulesLoaded() for each plugin
    │       └── 8. Return (or run event loop)
    │
    ▼
  exit
```
