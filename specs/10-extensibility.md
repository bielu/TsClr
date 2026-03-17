# 10 — Extensibility & Binding Providers

---

## 1. Overview

TsClr's extensibility model allows third-party .NET libraries to provide native
implementations for JavaScript APIs. The primary use case is implementing Node.js
built-in modules (fs, path, http, etc.) as .NET code, but the architecture is
general-purpose and supports any host API surface.

---

## 2. Binding Provider SPI

### 2.1 The IBindingProvider Interface

A binding provider is a .NET class that implements `IBindingProvider`:

```csharp
namespace TsClr.Runtime.Binding
{
    /// <summary>
    /// Service Provider Interface for extending TsClr with native host APIs.
    /// Binding providers register module implementations that are invoked when
    /// TypeScript code imports the corresponding module specifier.
    /// </summary>
    public interface IBindingProvider
    {
        /// <summary>
        /// Unique name of this binding provider (e.g., "TsClr.Node").
        /// </summary>
        string Name { get; }

        /// <summary>
        /// Called once during Realm initialization. Register all provided modules.
        /// </summary>
        void Initialize(BindingContext context);

        /// <summary>
        /// Returns true if this provider handles the given module specifier.
        /// </summary>
        bool CanResolve(string specifier);

        /// <summary>
        /// Returns the module namespace object for the given specifier.
        /// </summary>
        JSValue ResolveModule(string specifier);
    }

    /// <summary>
    /// Context provided to binding providers during initialization.
    /// </summary>
    public class BindingContext
    {
        /// <summary>
        /// The runtime Realm (access to global object, intrinsics).
        /// </summary>
        public Realm Realm { get; }

        /// <summary>
        /// The event loop (for scheduling async work).
        /// </summary>
        public EventLoop EventLoop { get; }

        /// <summary>
        /// Register a module that this provider handles.
        /// </summary>
        public void RegisterModule(string specifier, Func<JSValue> factory);

        /// <summary>
        /// Register a global property (e.g., process, Buffer).
        /// </summary>
        public void RegisterGlobal(string name, JSValue value);

        /// <summary>
        /// Register a global property lazily (created on first access).
        /// </summary>
        public void RegisterGlobalLazy(string name, Func<JSValue> factory);

        /// <summary>
        /// Get a reference to another provider's module (for inter-provider deps).
        /// </summary>
        public JSValue RequireModule(string specifier);
    }
}
```

### 2.2 Registering a Binding Provider

Binding providers are registered in `tsclr.config.json`:

```jsonc
{
  "bindingProviders": [
    "TsClr.Node",                    // NuGet package name
    "MyCompany.CustomBindings"       // Custom provider
  ]
}
```

The compiler includes `<PackageReference>` items for each provider in the generated
project. At runtime, providers are discovered via assembly scanning for types
implementing `IBindingProvider`, or via explicit `[assembly: BindingProvider(typeof(...))]`
attributes.

### 2.3 Module Resolution with Providers

When the module resolver encounters a specifier:

```
1. Is it a clr: specifier? → CLR interop (spec 07)
2. Is it a relative/absolute path? → local file
3. Does a binding provider claim it? → provider.ResolveModule(specifier)
4. Is it in node_modules? → compile the package
5. Not found → error
```

For Node.js built-ins (e.g., `"fs"`, `"node:fs"`, `"path"`, `"node:path"`),
the `TsClr.Node` binding provider claims these specifiers and returns native
.NET implementations.

---

## 3. Writing a Binding Provider in C#

### 3.1 Minimal Example

```csharp
// MyProvider.csproj — a .NET class library
// References: TsClr.Runtime

using TsClr.Runtime;
using TsClr.Runtime.Binding;

[assembly: BindingProvider(typeof(MyProvider.MyBindingProvider))]

namespace MyProvider
{
    public class MyBindingProvider : IBindingProvider
    {
        public string Name => "MyProvider";

        public void Initialize(BindingContext context)
        {
            // Register a module: import { greet } from "my-provider"
            context.RegisterModule("my-provider", () => CreateMyModule());

            // Register a global: globalThis.myGlobal
            context.RegisterGlobal("myGlobal", new JSString("hello from C#!"));
        }

        public bool CanResolve(string specifier)
            => specifier == "my-provider";

        public JSValue ResolveModule(string specifier)
            => CreateMyModule();

        private JSValue CreateMyModule()
        {
            var module = new JSObject();
            module.Set(new JSString("greet"), new JSNativeFunction((thisArg, args) =>
            {
                var name = args.Length > 0 ? args[0].ToStringJS() : "World";
                return new JSString($"Hello, {name}!");
            }));
            return module;
        }
    }
}
```

Usage in TypeScript:

```typescript
import { greet } from "my-provider";
console.log(greet("David"));  // "Hello, David!"
console.log(myGlobal);         // "hello from C#!"
```

### 3.2 TypeScript Type Declarations

Binding providers should ship with TypeScript declaration files (`.d.ts`) so that
the TypeScript type-checker can validate usage:

```
MyProvider/
├── MyProvider.csproj
├── MyProvider.cs
└── types/
    └── my-provider.d.ts     ← shipped alongside the .NET assembly
```

```typescript
// types/my-provider.d.ts
declare module "my-provider" {
    export function greet(name?: string): string;
}
```

TsClr resolves `.d.ts` files for binding provider modules by checking:
1. The provider's package for a `types/` directory.
2. The `"tsclr:types"` field in the provider's NuGet metadata.
3. A `@types/` package in the project's `node_modules` (standard TS resolution).

---

## 4. Node.js Compatibility Layer (`TsClr.Node`)

### 4.1 Architecture

`TsClr.Node` is a binding provider that implements the Node.js API surface
using .NET APIs. It is distributed as a NuGet package and an npm package
(for the `.d.ts` types).

```
TsClr.Node/
├── src/
│   ├── NodeBindingProvider.cs        ← Main provider, registers all modules
│   ├── Modules/
│   │   ├── FsModule.cs               ← "fs" / "node:fs"
│   │   ├── FsSyncModule.cs           ← Synchronous fs operations
│   │   ├── FsPromisesModule.cs       ← "fs/promises"
│   │   ├── PathModule.cs             ← "node:path"
│   │   ├── OsModule.cs              ← "node:os"
│   │   ├── HttpModule.cs             ← "node:http"
│   │   ├── HttpsModule.cs            ← "node:https"
│   │   ├── NetModule.cs              ← "node:net"
│   │   ├── UrlModule.cs              ← "node:url"
│   │   ├── CryptoModule.cs           ← "node:crypto"
│   │   ├── StreamModule.cs           ← "node:stream"
│   │   ├── BufferModule.cs           ← "node:buffer" + global Buffer
│   │   ├── EventsModule.cs           ← "node:events" (EventEmitter)
│   │   ├── ChildProcessModule.cs     ← "node:child_process"
│   │   ├── WorkerThreadsModule.cs    ← "node:worker_threads"
│   │   ├── UtilModule.cs             ← "node:util"
│   │   ├── AssertModule.cs           ← "node:assert"
│   │   ├── ZlibModule.cs             ← "node:zlib"
│   │   ├── QuerystringModule.cs      ← "node:querystring"
│   │   ├── TimersModule.cs           ← "node:timers"
│   │   ├── ProcessGlobal.cs          ← global process object
│   │   ├── ConsoleGlobal.cs          ← global console (Node-enhanced)
│   │   └── ...
│   ├── Streams/
│   │   ├── ReadableStream.cs
│   │   ├── WritableStream.cs
│   │   ├── DuplexStream.cs
│   │   └── TransformStream.cs
│   └── Globals/
│       ├── BufferGlobal.cs
│       ├── ProcessGlobal.cs
│       └── GlobalFunctions.cs        ← __dirname, __filename, require
├── types/
│   ├── node:fs.d.ts
│   ├── node:path.d.ts
│   └── ... (or reference @types/node)
└── TsClr.Node.csproj
```

### 4.2 Provider Registration

```csharp
public class NodeBindingProvider : IBindingProvider
{
    public string Name => "TsClr.Node";

    public void Initialize(BindingContext context)
    {
        // Register all Node.js built-in modules
        context.RegisterModule("fs",          () => FsModule.Create(context));
        context.RegisterModule("node:fs",     () => FsModule.Create(context));
        context.RegisterModule("fs/promises", () => FsPromisesModule.Create(context));
        context.RegisterModule("path",        () => PathModule.Create(context));
        context.RegisterModule("node:path",   () => PathModule.Create(context));
        context.RegisterModule("os",          () => OsModule.Create(context));
        context.RegisterModule("node:os",     () => OsModule.Create(context));
        context.RegisterModule("http",        () => HttpModule.Create(context));
        context.RegisterModule("node:http",   () => HttpModule.Create(context));
        context.RegisterModule("https",       () => HttpsModule.Create(context));
        context.RegisterModule("node:https",  () => HttpsModule.Create(context));
        context.RegisterModule("events",      () => EventsModule.Create(context));
        context.RegisterModule("node:events", () => EventsModule.Create(context));
        context.RegisterModule("stream",      () => StreamModule.Create(context));
        context.RegisterModule("node:stream", () => StreamModule.Create(context));
        context.RegisterModule("buffer",      () => BufferModule.Create(context));
        context.RegisterModule("node:buffer", () => BufferModule.Create(context));
        context.RegisterModule("crypto",      () => CryptoModule.Create(context));
        context.RegisterModule("node:crypto", () => CryptoModule.Create(context));
        context.RegisterModule("util",        () => UtilModule.Create(context));
        context.RegisterModule("node:util",   () => UtilModule.Create(context));
        context.RegisterModule("child_process",      () => ChildProcessModule.Create(context));
        context.RegisterModule("node:child_process",  () => ChildProcessModule.Create(context));
        context.RegisterModule("worker_threads",     () => WorkerThreadsModule.Create(context));
        context.RegisterModule("node:worker_threads", () => WorkerThreadsModule.Create(context));
        context.RegisterModule("assert",     () => AssertModule.Create(context));
        context.RegisterModule("node:assert", () => AssertModule.Create(context));
        context.RegisterModule("url",         () => UrlModule.Create(context));
        context.RegisterModule("node:url",    () => UrlModule.Create(context));
        context.RegisterModule("querystring",      () => QuerystringModule.Create(context));
        context.RegisterModule("node:querystring",  () => QuerystringModule.Create(context));
        context.RegisterModule("zlib",        () => ZlibModule.Create(context));
        context.RegisterModule("node:zlib",   () => ZlibModule.Create(context));
        context.RegisterModule("timers",      () => TimersModule.Create(context));
        context.RegisterModule("node:timers", () => TimersModule.Create(context));
        context.RegisterModule("net",         () => NetModule.Create(context));
        context.RegisterModule("node:net",    () => NetModule.Create(context));

        // Register Node.js globals
        context.RegisterGlobal("process", ProcessGlobal.Create(context));
        context.RegisterGlobal("Buffer", BufferGlobal.CreateConstructor(context));
        context.RegisterGlobal("__dirname", JSValue.Undefined);   // set per-module
        context.RegisterGlobal("__filename", JSValue.Undefined);  // set per-module
    }

    public bool CanResolve(string specifier)
    {
        return specifier.StartsWith("node:") || NodeBuiltins.Contains(specifier);
    }

    public JSValue ResolveModule(string specifier) { ... }
}
```

### 4.3 Example: fs Module Implementation

```csharp
public static class FsModule
{
    public static JSObject Create(BindingContext context)
    {
        var fs = new JSObject();

        // fs.readFileSync(path, options?)
        fs.DefineMethod("readFileSync", (thisArg, args) =>
        {
            var path = args[0].ToStringJS();
            var options = args.Length > 1 ? args[1] : JSValue.Undefined;
            var encoding = GetEncoding(options);

            if (encoding != null)
            {
                var text = File.ReadAllText(path, encoding);
                return new JSString(text);
            }
            else
            {
                var bytes = File.ReadAllBytes(path);
                return BufferGlobal.FromBytes(bytes);
            }
        }, length: 1);

        // fs.readFile(path, options?, callback)
        fs.DefineMethod("readFile", (thisArg, args) =>
        {
            var path = args[0].ToStringJS();
            JSValue optionsOrCallback = args.Length > 1 ? args[1] : JSValue.Undefined;
            JSValue callback;
            string? encoding = null;

            if (optionsOrCallback.IsCallable())
            {
                callback = optionsOrCallback;
            }
            else
            {
                encoding = GetEncodingName(optionsOrCallback);
                callback = args.Length > 2 ? args[2] : JSValue.Undefined;
            }

            // Schedule async I/O
            Task.Run(async () =>
            {
                try
                {
                    JSValue result;
                    if (encoding != null)
                        result = new JSString(await File.ReadAllTextAsync(path));
                    else
                        result = BufferGlobal.FromBytes(await File.ReadAllBytesAsync(path));

                    context.EventLoop.EnqueueMicrotask(() =>
                        callback.Call(JSValue.Undefined, new[] { JSValue.Null, result }));
                }
                catch (Exception ex)
                {
                    var error = NodeError.FromException(ex);
                    context.EventLoop.EnqueueMicrotask(() =>
                        callback.Call(JSValue.Undefined, new[] { error }));
                }
            });

            return JSValue.Undefined;
        }, length: 2);

        // fs.writeFileSync(path, data, options?)
        fs.DefineMethod("writeFileSync", (thisArg, args) =>
        {
            var path = args[0].ToStringJS();
            var data = args[1];
            var encoding = args.Length > 2 ? GetEncoding(args[2]) : Encoding.UTF8;

            if (data is JSString str)
                File.WriteAllText(path, str.Value, encoding);
            else if (data is JSBuffer buf)
                File.WriteAllBytes(path, buf.ToByteArray());
            else
                File.WriteAllText(path, data.ToStringJS(), encoding);

            return JSValue.Undefined;
        }, length: 2);

        // fs.existsSync(path)
        fs.DefineMethod("existsSync", (thisArg, args) =>
        {
            var path = args[0].ToStringJS();
            return File.Exists(path) || Directory.Exists(path)
                ? JSValue.True : JSValue.False;
        }, length: 1);

        // fs.promises (namespace)
        fs.Set(new JSString("promises"), FsPromisesModule.Create(context));

        // ... all other fs methods ...

        return fs;
    }
}
```

### 4.4 Example: path Module Implementation

```csharp
public static class PathModule
{
    public static JSObject Create(BindingContext context)
    {
        var path = new JSObject();

        path.DefineMethod("join", (_, args) =>
        {
            var segments = args.Select(a => a.ToStringJS()).ToArray();
            return new JSString(Path.Combine(segments));
        }, length: 0);

        path.DefineMethod("resolve", (_, args) =>
        {
            var segments = args.Select(a => a.ToStringJS()).ToArray();
            var result = Path.GetFullPath(Path.Combine(segments));
            return new JSString(result);
        }, length: 0);

        path.DefineMethod("dirname", (_, args) =>
            new JSString(Path.GetDirectoryName(args[0].ToStringJS()) ?? ""),
            length: 1);

        path.DefineMethod("basename", (_, args) =>
        {
            var p = args[0].ToStringJS();
            var ext = args.Length > 1 ? args[1].ToStringJS() : null;
            var name = Path.GetFileName(p);
            if (ext != null && name.EndsWith(ext))
                name = name[..^ext.Length];
            return new JSString(name);
        }, length: 1);

        path.DefineMethod("extname", (_, args) =>
            new JSString(Path.GetExtension(args[0].ToStringJS())),
            length: 1);

        path.DefineMethod("isAbsolute", (_, args) =>
            Path.IsPathRooted(args[0].ToStringJS()) ? JSValue.True : JSValue.False,
            length: 1);

        path.DefineMethod("relative", (_, args) =>
            new JSString(Path.GetRelativePath(args[0].ToStringJS(), args[1].ToStringJS())),
            length: 2);

        path.DefineMethod("parse", (_, args) =>
        {
            var p = args[0].ToStringJS();
            var obj = new JSObject();
            obj.Set(new JSString("root"), new JSString(Path.GetPathRoot(p) ?? ""));
            obj.Set(new JSString("dir"), new JSString(Path.GetDirectoryName(p) ?? ""));
            obj.Set(new JSString("base"), new JSString(Path.GetFileName(p)));
            obj.Set(new JSString("ext"), new JSString(Path.GetExtension(p)));
            obj.Set(new JSString("name"), new JSString(Path.GetFileNameWithoutExtension(p)));
            return obj;
        }, length: 1);

        path.Set(new JSString("sep"), new JSString(Path.DirectorySeparatorChar.ToString()));
        path.Set(new JSString("delimiter"), new JSString(Path.PathSeparator.ToString()));

        return path;
    }
}
```

---

## 5. EventEmitter Pattern

Many Node.js APIs use `EventEmitter`. The `TsClr.Node` provider includes a
full implementation:

```csharp
public class NodeEventEmitter : JSObject
{
    private readonly Dictionary<string, List<JSFunction>> listeners = new();

    public void DefineEventEmitterMethods()
    {
        DefineMethod("on", On, length: 2);
        DefineMethod("addListener", On, length: 2);  // alias
        DefineMethod("once", Once, length: 2);
        DefineMethod("off", Off, length: 2);
        DefineMethod("removeListener", Off, length: 2);  // alias
        DefineMethod("removeAllListeners", RemoveAllListeners, length: 0);
        DefineMethod("emit", Emit, length: 1);
        DefineMethod("listenerCount", ListenerCount, length: 1);
        DefineMethod("listeners", Listeners, length: 1);
        DefineMethod("rawListeners", RawListeners, length: 1);
        DefineMethod("prependListener", PrependListener, length: 2);
        DefineMethod("prependOnceListener", PrependOnceListener, length: 2);
        DefineMethod("eventNames", EventNames, length: 0);
    }

    // ... implementations ...
}
```

---

## 6. Streams

Node.js streams are implemented using .NET's `System.IO.Stream` and
`System.IO.Pipelines.Pipe` underneath:

```csharp
public class NodeReadableStream : NodeEventEmitter
{
    private readonly Stream dotnetStream;
    private readonly PipeReader reader;
    private bool flowing = false;

    // Implements: read(), pipe(), unpipe(), pause(), resume(),
    //            setEncoding(), destroy(), [Symbol.asyncIterator]()

    // When in flowing mode, reads from the .NET stream and emits
    // 'data' events on the event loop
    private async Task PumpAsync()
    {
        while (flowing)
        {
            var result = await reader.ReadAsync();
            if (result.IsCompleted) break;
            var buffer = result.Buffer;
            // Convert to Buffer/string and emit 'data' event
            eventLoop.EnqueueMicrotask(() =>
                Emit("data", BufferGlobal.FromReadOnlySequence(buffer)));
            reader.AdvanceTo(buffer.End);
        }
        eventLoop.EnqueueMicrotask(() => Emit("end"));
    }
}
```

---

## 7. Provider Discovery and Loading

### 7.1 NuGet-based Providers

Providers distributed as NuGet packages are referenced in `tsclr.config.json`:

```jsonc
{
  "bindingProviders": ["TsClr.Node"]
}
```

The build system adds `<PackageReference Include="TsClr.Node" />` to the generated
project. At runtime, providers are discovered via:

```csharp
// Assembly scanning:
var providerTypes = AppDomain.CurrentDomain.GetAssemblies()
    .SelectMany(a => a.GetCustomAttributes<BindingProviderAttribute>())
    .Select(attr => attr.ProviderType);

foreach (var type in providerTypes)
{
    var provider = (IBindingProvider)Activator.CreateInstance(type);
    provider.Initialize(context);
    registry.Register(provider);
}
```

### 7.2 Local Providers

For project-specific bindings, providers can be C# projects in the same solution:

```jsonc
{
  "bindingProviders": [
    "TsClr.Node",
    "./bindings/MyBindings.csproj"    // local project reference
  ]
}
```

### 7.3 Type Declaration Discovery

For TypeScript type-checking to work with binding providers, the compiler needs
`.d.ts` files for each provided module. Discovery order:

1. Provider package includes `types/` directory.
2. Provider's NuGet metadata has `tsclr:types` property.
3. `@types/*` package in `node_modules` (standard TS path).
4. `tsconfig.json` `"types"` / `"typeRoots"` configuration.
5. Built-in: `@types/node` for `TsClr.Node`.

---

## 8. Testing Binding Providers

TsClr provides a test harness for binding providers:

```csharp
[TestClass]
public class FsModuleTests
{
    private TsClrTestHost host;

    [TestInitialize]
    public void Setup()
    {
        host = new TsClrTestHost()
            .WithBindingProvider<NodeBindingProvider>()
            .WithTempDirectory();
    }

    [TestMethod]
    public async Task ReadFileSync_ReturnsContents()
    {
        host.WriteFile("test.txt", "hello");

        var result = await host.EvalAsync(@"
            import fs from 'node:fs';
            export const content = fs.readFileSync('test.txt', 'utf-8');
        ");

        Assert.AreEqual("hello", result.GetExport("content").ToStringJS());
    }
}
```

---

## 9. Provider API Versioning

The `IBindingProvider` interface is versioned. Providers declare which version
they target:

```csharp
[BindingProvider(typeof(MyProvider), ApiVersion = 1)]
```

The runtime checks compatibility and provides clear error messages when a provider
targets an incompatible API version.

---

## 10. Security Considerations

Binding providers have full .NET access. The compiler emits warnings when:
- A provider is loaded from an untrusted source.
- A provider registers globals that shadow ES built-ins.
- A provider overrides module specifiers that another provider already claims.

In future, a sandboxing mode may restrict provider capabilities via .NET's
code access security or assembly load contexts.
