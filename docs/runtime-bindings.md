# Runtime Object Binding

TsClr maps C# classes to JavaScript APIs using normal C# conventions. Write regular C# — public members are automatically available in JavaScript.

## The Golden Rule

**Write normal C# code.** The binding system follows your access modifiers:

- `public` → visible to JavaScript
- `internal` / `private` → hidden from JavaScript
- Return types are auto-converted
- Method names are auto-camelCased (`DoSomething` → `doSomething`)

Only use `[JSExport]` to mark classes for exposure and optionally override names.

## Quick Start

```csharp
[JSExport("Counter")]
public class Counter
{
    private int _count;

    public int Value => _count;
    public void Increment() => _count++;
    public void Reset() => _count = 0;
}
```

```javascript
const c = new Counter();
c.increment();
c.increment();
console.log(c.value); // 2
```

## Attributes

There are only two attributes in the entire system:

| Attribute | Target | Purpose |
|-----------|--------|---------|
| `[JSExport]` | Class or member | Mark for JS exposure, optionally set name |
| `[JSIgnore]` | Member | Hide a public member from JS |

### `[JSExport]` on a Class

| Usage | Effect |
|-------|--------|
| `[JSExport]` | Members installed on the global object |
| `[JSExport("Math")]` | Named scope (static class) or constructor (instance class) |
| `[JSExport("console", AsScope = true)]` | Explicitly a scope object, not a constructor |

### `[JSExport]` on a Member

| Usage | Effect |
|-------|--------|
| No attribute | Exposed with camelCased C# name (default) |
| `[JSExport("customName")]` | Override the JS name |

## How Classes Map to JavaScript

The binding system decides how to install a class based on its shape:

| C# Class | `AsScope` | JS Result |
|-----------|-----------|-----------|
| `static class` | — | Named scope object (like `Math`) |
| Class + `AsScope = true` | `true` | Named scope object (like `console`) |
| Class + public constructor | `false` | JS constructor + prototype (like `AbortController`) |
| Class + no public constructor + instance members | `false` | Non-constructable object with prototype (like `AbortSignal`) |
| `[JSExport]` (no name) | — | Members on global object |

## Patterns

### Global Functions

No name → members go directly on the global object:

```csharp
[JSExport]
public static class GlobalFunctions
{
    public static bool IsNaN(double x) => double.IsNaN(x);
    public static double ParseInt(string str, double radix) { /* ... */ }
}
```

```javascript
isNaN(NaN);         // true
parseInt("ff", 16); // 255
```

### Named Scope — Static Class

A static class with a name becomes a scope object:

```csharp
[JSExport("Math")]
public static class MathBindings
{
    public static double Abs(double x) => Math.Abs(x);
    public static double Floor(double x) => Math.Floor(x);
    public static double PI => Math.PI;
}
```

```javascript
Math.abs(-5);  // 5
Math.PI;       // 3.14159...
```

### Named Scope — Instance with Dependencies

Use `AsScope = true` for non-static classes that should be scope objects, not constructors. This is for bindings that need dependency injection:

```csharp
[JSExport("console", AsScope = true)]
public class ConsoleBindings
{
    private readonly TextWriter _out;

    public ConsoleBindings(TextWriter stdout, TextWriter stderr) { _out = stdout; }

    public void Log(JSValue[] args) => _out.WriteLine(FormatArgs(args));
    public void Error(JSValue[] args) => _err.WriteLine(FormatArgs(args));
}
```

```csharp
// Registration with injected dependencies
JSBindingRegistry.Install(realm, new ConsoleBindings(Console.Out, Console.Error));
```

```javascript
console.log("hello");  // works — scope object, not a constructor
new console();         // won't happen — it's a scope
```

### JS Constructor

A named non-static class with a public constructor becomes a JS constructor:

```csharp
[JSExport("AbortController")]
public class AbortController
{
    private readonly AbortSignal _signal = new();

    public AbortSignal Signal => _signal;  // auto-wrapped to JS object

    public void Abort(JSValue[] args) { _signal.DoAbort(reason); }
}
```

```javascript
const ac = new AbortController();
ac.signal.aborted;  // false
ac.abort("reason");
ac.signal.aborted;  // true
```

### Non-Constructable Object

No public constructor but has instance members → JS object type that can't be `new`'d, but instances can be returned from factories:

```csharp
[JSExport("AbortSignal")]
public class AbortSignal
{
    internal AbortSignal() { }  // no public ctor → new AbortSignal() throws

    // Instance members → prototype (on returned signal objects)
    public bool Aborted => _aborted;
    public JSValue Reason => _reason;
    public void ThrowIfAborted() { /* ... */ }
    public void AddEventListener(string type, JSValue callback) { /* ... */ }

    // Static members → constructor statics
    [JSExport("abort")]
    public static AbortSignal AbortFactory(JSValue[] args) { /* ... */ }
    public static AbortSignal Timeout(double ms) { /* ... */ }
}
```

```javascript
new AbortSignal();             // TypeError: AbortSignal is not a constructor
AbortSignal.abort("reason");   // works — returns a signal object
AbortSignal.timeout(5000);     // works
```

### Mixed Static + Instance

A single class can have both. Static members go on the constructor, instance members on the prototype:

```csharp
[JSExport("AbortSignal")]
public class AbortSignal
{
    internal AbortSignal() { }

    // Instance → prototype
    public bool Aborted => _aborted;
    public void AddEventListener(string type, JSValue callback) { /* ... */ }

    // Static → constructor
    [JSExport("abort")]
    public static AbortSignal AbortFactory(JSValue[] args) { /* ... */ }
    public static AbortSignal Timeout(double ms) { /* ... */ }

    // Hidden from JS
    [JSIgnore] internal void DoAbort(JSValue reason) { /* ... */ }
}
```

## Return Type Auto-Conversion

Methods return normal C# types — the runtime converts automatically:

| C# Return Type | JavaScript |
|----------------|-----------|
| `void` | `undefined` |
| `double`, `int`, `long`, `float` | number |
| `string` | string |
| `bool` | boolean |
| `JSValue` | passed through |
| `JSObject` | object |
| Any `[JSExport]` class | auto-wrapped object with prototype |
| `null` | `undefined` |

Returning a C# object that has `[JSExport]` auto-wraps it:

```csharp
public AbortSignal Signal => _signal;  // auto-wrapped, no manual conversion needed
```

## Parameter Type Conversion

| C# Parameter | Converted From JS |
|--------------|-------------------|
| `double` | `ToNumber()` |
| `int` | `(int)ToNumber()` |
| `string` | `ToStringJS()` |
| `bool` | `ToBoolean()` |
| `JSValue` | raw, no conversion |
| `JSValue[]` | rest params |
| `JSObject` | `.AsObject()` |

## `[JSExport("name")]` on Members — Rename

Only needed when the auto-camelCased name isn't what you want:

```csharp
[JSExport("abort")]
public static AbortSignal AbortFactory(JSValue[] args) { /* ... */ }
// JS: AbortSignal.abort()  (not "abortFactory")
```

## `[JSIgnore]` — Hide

Hide public members from JS:

```csharp
[JSIgnore] public CancellationToken Token => _cts.Token;
```

Or just use `internal`:

```csharp
internal void DoAbort(JSValue reason) { /* ... */ }
```

## Registration

There are three registration approaches. Default to `[JSExport]` data-driven bindings whenever possible. Fall back to `ICreatePrototype` only when the binding system can't express your needs.

### 1. `[JSExport]` — Data-Driven (Default)

The preferred approach. `InstallBuiltins` discovers and installs all `[JSExport]` classes from the runtime assembly:

```csharp
JSBindingRegistry.InstallBuiltins(realm);
```

This handles:
- Static classes → scope objects
- Non-static classes with constructors → JS constructors
- Non-static classes without constructors → non-constructable objects

Works well for: Date, Map, Set, Error types, AbortController, TextEncoder, WeakRef, etc.

### 2. `ICreatePrototype` — Manual Prototype Configuration

For types that can't be expressed with `[JSExport]` — typically because they have non-standard calling conventions, operate on primitives via `thisArg`, or need custom constructor/prototype wiring.

Implement the `ICreatePrototype` interface with a static `Register(Realm)` method. The registry auto-discovers all implementations during `InstallBuiltins`.

```csharp
public class NumberPrototype : ICreatePrototype
{
    public static void Register(Realm realm)
    {
        var proto = realm.NumberPrototype;
        proto.DefineMethod("toFixed", ToFixed, 1);
        proto.DefineMethod("toString", ToString, 1);

        var ctor = new JSFunction(
            (_, args) => JSValue.FromDouble(args.Length > 0 ? args[0].ToNumber() : 0),
            "Number", 1);
        ctor.Set("prototype", JSValue.FromObject(proto));
        JSBindingRegistry.InstallMembersOnTarget(ctor, typeof(NumberStatics));
        realm.GlobalObject.Set("Number", JSValue.FromObject(ctor));
    }

    public static JSValue ToFixed(JSValue thisArg, JSValue[] args) { /* ... */ }
    public static JSValue ToString(JSValue thisArg, JSValue[] args) { /* ... */ }
}
```

**When to use `ICreatePrototype`:**
- **Primitive wrappers** (Number, String, Boolean) — prototype methods operate on `thisArg` (a primitive), not a backing C# instance
- **Non-standard constructors** — Symbol() returns a primitive; Promise() takes an executor; TypedArrays have 12 variants
- **Special prototype chains** — Iterator helpers need a shared prototype across lazy iterators
- **Custom call-vs-new behavior** — Proxy requires `new`; Symbol rejects `new`

**Currently using `ICreatePrototype`:** NumberPrototype, StringPrototype, ArrayPrototype, ObjectStatics, SymbolConstructor, PromiseConstructor, TypedArrayConstructor, ProxyConstructor, IteratorHelpers, RegExpConstructor, BooleanConstructor, ReflectObject

### 3. Manual Instance Registration (Dependency Injection)

Instance classes that need dependencies are registered explicitly:

```csharp
JSBindingRegistry.Install(realm, new ConsoleBindings(Console.Out, Console.Error));
JSBindingRegistry.Install(realm, new FetchApi(httpClient));
JSBindingRegistry.Install(realm, new PerformanceBindings());
```

`AsScope = true` on the class tells the registry to install as a scope even though an instance is provided.

### Wrapping Instances Programmatically

Usually automatic via return type conversion. Manual if needed:

```csharp
JSValue jsSignal = JSBindingRegistry.Wrap(realm, mySignalInstance);
```

### Choosing the Right Approach

```
Can [JSExport] express it?
  ├─ Yes → Use [JSExport] (data-driven, convention-based)
  └─ No  → Does it need custom prototype/constructor wiring?
              ├─ Yes → Use ICreatePrototype (auto-discovered, self-contained)
              └─ No  → Use manual Install() (dependency injection)
```

## File Organization

```
Globals/          — JS language globals
  MathBindings         [JSExport("Math")]
  ConsoleBindings      [JSExport("console", AsScope = true)]
  TimerBindings        [JSExport]
  GlobalFunctions      [JSExport]
  GlobalConstants      [JSExport]
  ReflectBindings      [JSExport("Reflect")]
  JSONBindings         [JSExport("JSON")]

WebApis/          — Web Platform APIs
  FetchApi             [JSExport]
  AbortApi             [JSExport("AbortController")] + [JSExport("AbortSignal")]
  EncodingBindings     [JSExport]
  NavigatorBindings    [JSExport("navigator")]
  PerformanceBindings  [JSExport("performance", AsScope = true)]

Node/             — Node.js modules
  PathBindings         [JSExport("path")]
  OsBindings           [JSExport("os")]
  ProcessBindings      [JSExport("process")]
```
