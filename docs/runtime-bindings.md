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
public class Counter : JSObject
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
c.myCustomProp = 42;  // works — JSObject is mutable from JS
```

## Core Principle: JSObject Inheritance

Every non-static class exposed to JavaScript **must extend `JSObject`** (directly or indirectly). This is because JavaScript objects are mutable — user code can add properties, modify prototypes, and pass objects to `Object.defineProperty`. Extending `JSObject` ensures your C# objects behave correctly in all these scenarios.

```csharp
// ✅ Correct — extends JSObject
[JSExport("EventEmitter", Module = "events")]
public class EventEmitter : JSObject { ... }

// ✅ Correct — extends EventEmitter which extends JSObject
[JSExport]
public class HttpServer : EventEmitter { ... }

// ✅ Correct — static classes don't need JSObject (they're just function containers)
[JSExport(Module = "path")]
public static class Path { ... }
```

When you return a `[JSExport]` class instance from any method, the runtime auto-installs a prototype with trampolines for all public methods. No manual `DefineMethod` calls needed — the C# class declaration IS the API definition.

## Two Patterns for Exposing Code

### 1. Static Classes → Function/Property Extensions

Static classes add their members to a scope (global, named object, or module). They don't create JS objects — they define functions and properties.

Use for: `setTimeout`, `Math.abs`, `path.join`, `JSON.parse`, etc.

```csharp
// Global functions (no name → global scope)
[JSExport]
public static class GlobalFunctions
{
    public static bool IsNaN(double x) => double.IsNaN(x);
    [JSExport("setTimeout")]
    public double SetTimeout(JSValue callback, double delay = 0) { ... }
}

// Named scope (static class with name)
[JSExport("Math")]
public static class MathBindings
{
    public static double Abs(double x) => Math.Abs(x);
    public static double PI => Math.PI;
}

// Module scope
[JSExport(Module = "path")]
public static class Path
{
    public static string Join(JSValue[] args) { ... }
    public static string Resolve(JSValue[] args) { ... }
}
```

### 2. Non-Static Classes → JavaScript Objects

Non-static classes extending `JSObject` become full JavaScript objects. Their public instance methods go on the prototype, static methods go on the constructor.

Use for: `EventEmitter`, `Buffer`, `AbortController`, `Map`, `Set`, `Date`, etc.

```csharp
[JSExport("EventEmitter", Module = "events")]
public class EventEmitter : JSObject
{
    // Instance methods → prototype
    public EventEmitter On(string eventName, JSValue fn) { ... }
    public bool Emit(JSValue[] args) { ... }

    // Instance properties → prototype getters
    public double ListenerCount(string eventName) => ...;
}

[JSExport("Buffer")]
public class NodeBuffer : JSObject
{
    // Static methods → constructor (Buffer.from, Buffer.alloc)
    public static NodeBuffer From(JSValue[] args) { ... }
    public static NodeBuffer Alloc(JSValue[] args) { ... }
    public static bool IsBuffer(JSValue[] args) { ... }

    // Instance methods → prototype (buf.toString, buf.slice)
    public JSValue ToString(JSValue[] args) { ... }
    public NodeBuffer Slice(JSValue[] args) { ... }
    public int BufferLength => Length;  // property → prototype getter
}
```

```javascript
const buf = Buffer.from("hello");
buf.toString();          // "hello" — instance method
buf.myProp = 42;         // works — JSObject is mutable
Buffer.isBuffer(buf);    // true — static method on constructor
```

## Attributes

| Attribute | Target | Purpose |
|-----------|--------|---------|
| `[JSExport]` | Class or member | Mark for JS exposure, optionally set name |
| `[JSExport(Module = "name")]` | Class | Expose as a Node.js-style module |
| `[JSExport(AsScope = true)]` | Class | Force scope object (not constructor) |
| `[JSIgnore]` | Member | Hide a public member from JS |

### `[JSExport]` on a Class

| Usage | Effect |
|-------|--------|
| `[JSExport]` | Members installed on the global object |
| `[JSExport("Math")]` on static class | Named scope object |
| `[JSExport("Buffer")]` on non-static class | JS constructor + prototype |
| `[JSExport("console", AsScope = true)]` | Scope object, not constructor |
| `[JSExport(Module = "http")]` | Node.js module (`require('http')`) |

### `[JSExport]` on a Member

| Usage | Effect |
|-------|--------|
| No attribute | Exposed with camelCased C# name |
| `[JSExport("customName")]` | Override the JS name |

## Internal Property Access

JSObject has property access methods prefixed with `TsClr` to avoid collisions with user-facing JavaScript method names:

```csharp
// Internal property access (C# runtime code)
obj.TsClrGet("key");         // get property
obj.TsClrSet("key", value);  // set property
obj.TsClrHas("key");         // check property
obj.TsClrDelete("key");      // delete property
```

These are renamed from `Get`/`Set`/`Has`/`Delete` to prevent conflicts with classes like `Map` (which has its own `Get`/`Set`/`Has`/`Delete` that are JS-facing methods).

The CIL emitter uses static methods (`JSValue.GetProp`, `JSValue.SetProp`) which are unaffected.

## Return Type Auto-Conversion

| C# Return Type | JavaScript |
|----------------|-----------|
| `void` | `undefined` |
| `double`, `int`, `long`, `float` | number |
| `string` | string |
| `bool` | boolean |
| `JSValue` | passed through |
| `JSObject` subclass | object with auto-installed prototype |
| Any `[JSExport]` class extending `JSObject` | object with methods from class |
| `null` | `undefined` |

## Parameter Type Conversion

| C# Parameter | Converted From JS |
|--------------|-------------------|
| `double` | `ToNumber()` |
| `int` | `(int)ToNumber()` |
| `string` | `ToStringJS()` |
| `bool` | `ToBoolean()` |
| `JSValue` | raw, no conversion |
| `JSValue[]` | rest params (all remaining args) |
| `JSObject` | `.AsObject()` |

## Registration

### 1. `[JSExport]` — Data-Driven (Default)

`InstallBuiltins` discovers all `[JSExport]` types from the runtime assembly. For external assemblies (TsClr.Node, PackageShims), use `Install(realm, assembly)` which scans static classes, and `IModuleProvider.Install` for module-scoped types.

### 2. `ICreatePrototype` — Manual Prototype Configuration

For types that can't use `[JSExport]` — primitive wrappers (Number, String, Boolean), non-standard constructors (Promise, Symbol), special prototype chains.

```csharp
public class ArrayPrototype : ICreatePrototype
{
    public static void Register(Realm realm)
    {
        realm.GlobalObject.TsClrSet("Array", CreateConstructor());
    }
}
```

### 3. Manual Instance Registration

For classes that need injected dependencies:

```csharp
JSBindingRegistry.Install(realm, new Console(stdout, stderr));
```

### Choosing the Right Approach

```
Can [JSExport] express it?
  ├─ Yes → Use [JSExport] on a JSObject subclass
  └─ No  → Does it need custom prototype/constructor wiring?
              ├─ Yes → Use ICreatePrototype
              └─ No  → Use manual Install() (dependency injection)
```
