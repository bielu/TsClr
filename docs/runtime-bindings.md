# Runtime Object Binding

TsClr provides an attribute-driven binding system that maps C# classes to JavaScript APIs. Public members are exposed by default — no boilerplate needed.

## Quick Start

```csharp
[JSObject("Counter")]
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
c.reset();
```

## Core Concepts

### Convention Over Configuration

All public members on a marked class are exposed to JavaScript automatically:

- **Public methods** → JS callable functions
- **Public properties** → JS property getters
- **C# name** → camelCase in JS (`DoSomething` → `doSomething`)
- **Access modifiers work as expected** — `internal`/`private` members are hidden from JS

Use attributes only when you need to deviate from the conventions.

### Attributes

| Attribute | Target | Purpose |
|-----------|--------|---------|
| `[JSObject("Name")]` | Class | Maps a class to a JS constructor + prototype |
| `[JSScope("path")]` | Class | Installs members directly on a scope object |
| `[JSAlias("name")]` | Method, Property | Override the JS name |
| `[JSIgnore]` | Method, Property | Hide a public member from JS |

## `[JSObject]` — Constructor + Prototype Binding

Maps a C# class to a JavaScript constructor with a prototype. Supports mixed static and instance members.

### Instance Members → Prototype

```csharp
[JSObject("Point")]
public class Point
{
    public double X { get; set; }
    public double Y { get; set; }

    public Point(double x, double y) { X = x; Y = y; }

    public double DistanceTo(double x, double y)
        => Math.Sqrt((X - x) * (X - x) + (Y - y) * (Y - y));

    public override string ToString() => $"({X}, {Y})";
}
```

```javascript
const p = new Point(3, 4);
console.log(p.x, p.y);           // 3 4
console.log(p.distanceTo(0, 0)); // 5
console.log(p.toString());       // (3, 4)
```

### Static Members → Constructor Statics

Static methods and properties are installed on the constructor object itself.

```csharp
[JSObject("Color")]
public class Color
{
    public int R { get; }
    public int G { get; }
    public int B { get; }

    public Color(double r, double g, double b) { R = (int)r; G = (int)g; B = (int)b; }

    // Static factory → Color.fromHex("#ff0000")
    public static JSValue FromHex(string hex) { /* ... */ }

    // Static property → Color.red
    public static JSValue Red => new Color(255, 0, 0).ToJSValue();
}
```

```javascript
const c = new Color(128, 64, 32);
const red = Color.red;
const blue = Color.fromHex("#0000ff");
```

### Non-Constructable Classes

If there's no public constructor, `new` throws a `TypeError`. Useful for utility namespaces with only static methods.

```csharp
[JSObject("AbortSignal")]
public class AbortSignal
{
    internal AbortSignal() { }  // no public ctor

    // Only statics are accessible from JS
    public static JSValue Abort(JSValue[] args) { /* ... */ }
    public static JSValue Timeout(double ms) { /* ... */ }
}
```

```javascript
new AbortSignal();              // TypeError: AbortSignal is not a constructor
AbortSignal.abort("reason");    // works
AbortSignal.timeout(5000);      // works
```

### Mixed Static + Instance

A class can have both. Static members go on the constructor, instance members on the prototype.

```csharp
[JSObject("AbortSignal")]
public class AbortSignal
{
    internal AbortSignal() { }

    // Instance → prototype
    public bool Aborted => _aborted;
    public JSValue Reason => _reason;
    public void ThrowIfAborted() { /* ... */ }
    public void AddEventListener(string type, JSValue callback) { /* ... */ }

    // Static → constructor
    [JSAlias("abort")]
    public static JSValue AbortFactory(JSValue[] args) { /* ... */ }
    public static JSValue Timeout(double ms) { /* ... */ }

    // Internal helper — hidden from JS automatically
    [JSIgnore]
    public JSValue ToJSValue() => JSBindingRegistry.Wrap(Realm.Current, this);
}
```

## `[JSScope]` — Scope Object Binding

Installs members directly on a scope object (like `Math`, `console`, `JSON`). Good for utility namespaces that aren't constructors.

### Static Scope

```csharp
[JSScope("Math")]
public static class MathBindings
{
    public static double Abs(double x) => Math.Abs(x);
    public static double Floor(double x) => Math.Floor(x);
    public static double Random() => Random.Shared.NextDouble();

    // Property
    public static double PI => Math.PI;
}
```

```javascript
Math.abs(-5);     // 5
Math.floor(3.7);  // 3
Math.PI;          // 3.14159...
```

### Instance Scope (Dependency Injection)

For bindings that need state or dependencies, use a non-static class and register manually.

```csharp
[JSScope("console")]
public class ConsoleBindings
{
    private readonly TextWriter _stdout;
    private readonly TextWriter _stderr;

    public ConsoleBindings(TextWriter stdout, TextWriter stderr)
    {
        _stdout = stdout;
        _stderr = stderr;
    }

    public void Log(JSValue[] args) => Print(args, _stdout);
    public void Error(JSValue[] args) => Print(args, _stderr);
}
```

```csharp
// Registration — inject your dependencies
var console = new ConsoleBindings(Console.Out, Console.Error);
JSBindingRegistry.Install(realm, console);
```

## Registration

### Auto-Registration (Assembly Scanning)

Static `[JSScope]` and `[JSObject]` classes are auto-discovered during realm initialization:

```csharp
JSBindingRegistry.InstallBuiltins(realm);
// Scans the runtime assembly for all attributed static classes
```

### Manual Registration

Instance classes need manual registration (for dependency injection):

```csharp
// [JSScope] instance
JSBindingRegistry.Install(realm, new TimerBindings(eventLoop));

// [JSObject] type (installs constructor + prototype)
JSBindingRegistry.InstallObject(realm, typeof(MyClass));
```

### Wrapping C# Instances

Create a JSValue from a C# object with its `[JSObject]` prototype:

```csharp
var signal = new AbortSignal();
JSValue jsSignal = JSBindingRegistry.Wrap(realm, signal);
// jsSignal.aborted, jsSignal.throwIfAborted(), etc. all work
```

## Parameter Types

Methods automatically convert between JS and .NET types based on the parameter signature:

| C# Type | JS Conversion | Direction |
|---------|---------------|-----------|
| `double` | `ToNumber()` / `FromDouble()` | Both |
| `int` | `(int)ToNumber()` / `FromDouble()` | Both |
| `string` | `ToStringJS()` / `FromString()` | Both |
| `bool` | `ToBoolean()` / `FromBool()` | Both |
| `JSValue` | No conversion (raw) | Both |
| `JSValue[]` | Rest params (remaining args) | In |
| `JSObject` | `.AsObject()` | In |
| `void` | Returns `undefined` | Out |

## Controlling Exposure

### `[JSAlias("name")]` — Rename

Override the auto-generated camelCase name:

```csharp
[JSAlias("abort")]
public static JSValue AbortFactory(JSValue[] args) { /* ... */ }
// JS: AbortSignal.abort()  (not "abortFactory")
```

### `[JSIgnore]` — Hide

Exclude a public member from JS. Use when a member must be public for C# interop but shouldn't be visible to JS.

```csharp
[JSIgnore]
public CancellationToken Token => _cts.Token;  // C#-only

[JSIgnore]
public JSValue ToJSValue() => JSBindingRegistry.Wrap(Realm.Current, this);
```

### Access Modifiers

The simplest way to hide members — `internal` and `private` are never exposed:

```csharp
internal void DoAbort(JSValue reason) { /* ... */ }  // hidden
private int _count;                                    // hidden
```

## File Organization

Binding classes live alongside the APIs they expose:

```
Globals/          — JS language globals
  MathBindings.cs           [JSScope("Math")]
  ConsoleBindings.cs        [JSScope("console")]
  TimerBindings.cs          [JSScope("global")]
  GlobalFunctions.cs        [JSScope("global")]  isNaN, parseInt, etc.
  ReflectBindings.cs        [JSScope("Reflect")]

WebApis/          — Web Platform APIs
  FetchApi.cs               [JSScope("global")]  fetch() + constructors
  AbortApi.cs               [JSObject("AbortController")] + [JSObject("AbortSignal")]
  EncodingBindings.cs       [JSScope("global")]  atob, btoa
  NavigatorBindings.cs      [JSScope("navigator")]
  PerformanceBindings.cs    [JSScope("performance")]

Node/             — Node.js modules
  PathBindings.cs           [JSScope("path")]
  OsBindings.cs             [JSScope("os")]
  ProcessBindings.cs        [JSScope("process")]
```

## Legacy Attributes

`[JSExport]` and `[JSProperty]` still work as aliases for `[JSAlias]`. They're no longer required since public members are exposed by default, but existing code using them will continue to compile.
