# 03 — Runtime Library (`TsClr.Runtime`)

---

## 1. Overview

`TsClr.Runtime.dll` is a .NET class library that provides the foundational runtime
support for all TsClr-compiled code. Every compiled assembly references it. It
implements:

1. The **JSValue type hierarchy** (spec 02).
2. The **ECMAScript abstract operations** (type conversions, comparisons, property access).
3. **Built-in objects** (Object, Array, Function, String, Number, Boolean, Symbol,
   Error, Map, Set, WeakMap, WeakSet, Promise, Proxy, Reflect, RegExp, Date, JSON,
   Math, ArrayBuffer, DataView, TypedArrays, Intl, etc.).
4. The **prototype chain** mechanism.
5. **Module loading** and initialization.
6. **Closure environments**.
7. The **binding provider** SPI (for extensibility).
8. **Global object** and well-known intrinsics.

---

## 2. Namespace Structure

```
TsClr.Runtime
├── JSValue.cs                    // Root value type
├── JSUndefined.cs
├── JSNull.cs
├── JSBoolean.cs
├── JSNumber.cs
├── JSString.cs
├── JSBigInt.cs
├── JSSymbol.cs
├── JSObject.cs                   // Prototype-chain object
├── JSArray.cs
├── JSFunction.cs
├── JSRegExp.cs
├── JSProxy.cs
├── JSPromise.cs
├── JSError.cs
├── JSTypedArray.cs
│
├── Operations/
│   ├── JSRuntime.cs              // Top-level abstract operations
│   ├── TypeConversion.cs         // §7.1 — ToPrimitive, ToNumber, ToString, etc.
│   ├── Comparison.cs             // §7.2 — AbstractEquals, StrictEquals, relational
│   ├── Operators.cs              // §13 — Add, Subtract, typeof, instanceof, etc.
│   └── PropertyOps.cs            // §7.3 — Get, Set, HasProperty, etc.
│
├── Environment/
│   ├── GlobalObject.cs           // The global object (%globalThis%)
│   ├── Realm.cs                  // ES Realm (isolated global environment)
│   ├── ExecutionContext.cs        // Active execution context stack
│   ├── ClosureEnvironment.cs     // Captured variable environment
│   ├── EnvironmentRecord.cs      // Declarative, Object, Function, Global env records
│   └── LexicalScope.cs           // Scope chain node
│
├── Builtins/
│   ├── ObjectConstructor.cs      // Object, Object.prototype
│   ├── ArrayConstructor.cs       // Array, Array.prototype (+ all methods)
│   ├── FunctionConstructor.cs
│   ├── StringConstructor.cs
│   ├── NumberConstructor.cs
│   ├── BooleanConstructor.cs
│   ├── SymbolConstructor.cs
│   ├── ErrorConstructor.cs       // Error, TypeError, RangeError, etc.
│   ├── RegExpConstructor.cs
│   ├── DateConstructor.cs
│   ├── MapConstructor.cs
│   ├── SetConstructor.cs
│   ├── WeakMapConstructor.cs
│   ├── WeakSetConstructor.cs
│   ├── WeakRefConstructor.cs
│   ├── FinalizationRegistryConstructor.cs
│   ├── PromiseConstructor.cs
│   ├── ProxyConstructor.cs
│   ├── ReflectObject.cs
│   ├── MathObject.cs
│   ├── JSONObject.cs
│   ├── ArrayBufferConstructor.cs
│   ├── SharedArrayBufferConstructor.cs
│   ├── DataViewConstructor.cs
│   ├── TypedArrayConstructors.cs  // Int8Array through BigUint64Array
│   ├── IteratorHelpers.cs         // Iterator, AsyncIterator helpers (TC39)
│   ├── DisposableHelpers.cs       // DisposableStack, AsyncDisposableStack
│   ├── AtomicsObject.cs
│   ├── IntlNamespace.cs           // Intl.* (subset or full ICU integration)
│   └── WellKnownSymbols.cs        // Symbol.iterator, Symbol.asyncIterator, etc.
│
├── Modules/
│   ├── ModuleRegistry.cs          // Global module cache and resolution
│   ├── ModuleRecord.cs            // Per-module metadata and exports
│   ├── ModuleLoader.cs            // Orchestrates module initialization order
│   ├── ImportMeta.cs              // import.meta object
│   └── DynamicImport.cs           // import() expression support
│
├── Interop/
│   ├── ClrTypeProjection.cs       // Maps CLR types ↔ JSValue
│   ├── ClrMethodInvoker.cs        // Calls CLR methods with JS→CLR marshaling
│   ├── ClrPropertyAccessor.cs     // Gets/sets CLR properties
│   ├── ClrEventBridge.cs          // Bridges CLR events to JS event patterns
│   └── ClrDelegateFactory.cs      // Wraps JSFunction as CLR delegate
│
├── Binding/
│   ├── IBindingProvider.cs        // SPI interface
│   ├── BindingRegistry.cs         // Registered providers
│   └── BindingContext.cs          // Context passed to providers
│
├── Async/
│   ├── EventLoop.cs               // Microtask queue + macrotask scheduling
│   ├── MicrotaskQueue.cs          // PromiseJobs / queueMicrotask
│   └── TaskSchedulerBridge.cs     // Bridges .NET Task system to JS event loop
│
└── Diagnostics/
    ├── SourceMap.cs               // IL ↔ TS source mapping
    ├── StackTraceFormatter.cs     // Formats JS-style stack traces
    └── DebugInfo.cs               // Debug metadata for IDE integration
```

---

## 3. Global Object Initialization

When a TsClr program starts, the runtime initializes a `Realm`:

```csharp
public class Realm
{
    public GlobalObject GlobalObject { get; }
    public Dictionary<string, JSValue> Intrinsics { get; }   // %Object%, %Array%, etc.

    public static Realm Create(RealmOptions options)
    {
        var realm = new Realm();

        // 1. Create the global object
        realm.GlobalObject = new GlobalObject();

        // 2. Initialize all intrinsic objects (ES §9.3)
        realm.Intrinsics["%Object%"] = ObjectConstructor.Create(realm);
        realm.Intrinsics["%ObjectPrototype%"] = ObjectConstructor.CreatePrototype(realm);
        realm.Intrinsics["%Array%"] = ArrayConstructor.Create(realm);
        realm.Intrinsics["%ArrayPrototype%"] = ArrayConstructor.CreatePrototype(realm);
        realm.Intrinsics["%Function%"] = FunctionConstructor.Create(realm);
        realm.Intrinsics["%FunctionPrototype%"] = FunctionConstructor.CreatePrototype(realm);
        // ... all built-in constructors and prototypes ...

        // 3. Install well-known global properties
        //    globalThis, undefined, NaN, Infinity, eval, isNaN, isFinite,
        //    parseInt, parseFloat, encodeURI, decodeURI, encodeURIComponent,
        //    decodeURIComponent, escape, unescape
        realm.GlobalObject.InstallGlobalProperties(realm);

        // 4. Register binding providers
        foreach (var provider in options.BindingProviders)
        {
            provider.Initialize(realm);
        }

        return realm;
    }
}
```

---

## 4. Closure Environments

JavaScript closures are implemented as compiler-generated environment record objects.

### 4.1 How Closures Map to CLR

```typescript
// Source:
function makeCounter() {
    let count = 0;
    return {
        increment: () => ++count,
        get: () => count
    };
}
```

The compiler detects that `count` is captured by inner functions and hoists it into
a closure environment class:

```
// Generated CIL (pseudo-IL):
.class private sealed auto ansi 'Env$makeCounter' extends [System.Runtime]System.Object
{
    .field public float64 count        // captured variable

    .method public hidebysig specialname rtspecialname instance void .ctor() cil managed
    {
        ldarg.0
        call instance void [System.Runtime]System.Object::.ctor()
        ret
    }
}

// makeCounter itself:
.method public hidebysig static class [TsClr.Runtime]JSValue 'makeCounter'() cil managed
{
    .locals init (
        class Env$makeCounter env
    )

    // let count = 0;
    newobj instance void Env$makeCounter::.ctor()
    stloc.0                         // env = new Env$makeCounter()
    ldloc.0
    ldc.r8 0.0
    stfld float64 Env$makeCounter::count    // env.count = 0

    // Create the increment function (captures env)
    ldloc.0                         // push env for closure
    ldftn class [TsClr.Runtime]JSValue 'Lambda$increment'(class Env$makeCounter)
    // ... construct JSFunction wrapping this delegate with env ...

    // Similar for get function

    // Return object literal with both functions
    // ...
    ret
}

// Lambda$increment — a static method that receives the closure env
.method private hidebysig static class [TsClr.Runtime]JSValue
    'Lambda$increment'(class Env$makeCounter env) cil managed
{
    // ++count → env.count = env.count + 1; return env.count
    ldarg.0
    ldarg.0
    ldfld float64 Env$makeCounter::count
    ldc.r8 1.0
    add
    dup
    stfld float64 Env$makeCounter::count    // env.count += 1
    // box to JSNumber and return
    // ...
    ret
}
```

### 4.2 Nested Closure Chains

When closures are nested multiple levels deep, each level gets its own environment
class, and inner environments hold a reference to their parent:

```typescript
function outer() {
    let a = 1;
    function middle() {
        let b = 2;
        function inner() {
            return a + b;   // captures both outer and middle environments
        }
        return inner;
    }
    return middle;
}
```

```
Env$outer { field: a, }
Env$middle { field: b, field: parent → Env$outer }
inner() receives Env$middle, accesses b directly, accesses a via parent.a
```

### 4.3 Variable Mutation Through Closures

Because closure environments are reference types (CLR classes), mutations
through one closure are visible to all closures sharing the same environment.
This correctly implements JS closure semantics.

### 4.4 `let`/`const` in Loops

The per-iteration scoping of `let` in `for` loops requires creating a fresh
environment per iteration:

```typescript
for (let i = 0; i < 3; i++) {
    setTimeout(() => console.log(i), 100);
}
// Prints: 0, 1, 2 (not 3, 3, 3)
```

The compiler creates a new `Env$forBody` instance per iteration, copying the
loop variable into it.

---

## 5. Property Descriptors

The runtime implements full ES property descriptors:

```csharp
public class PropertyDescriptor
{
    // Data descriptor
    public JSValue? Value { get; set; }
    public bool Writable { get; set; }

    // Accessor descriptor
    public JSFunction? Get { get; set; }
    public JSFunction? Set { get; set; }

    // Common
    public bool Enumerable { get; set; }
    public bool Configurable { get; set; }

    public bool IsDataDescriptor => Value != null || Writable;
    public bool IsAccessorDescriptor => Get != null || Set != null;
}
```

Property storage on `JSObject` uses an ordered dictionary to maintain insertion
order (ES2015+ requirement for `for..in` and `Object.keys`).

---

## 6. Prototype Chain Implementation

### 6.1 Standard Prototype Chains

```
// Object.prototype → null
// Array.prototype → Object.prototype → null
// Function.prototype → Object.prototype → null

// User class:
class Animal { }
class Dog extends Animal { }

// Dog.prototype → Animal.prototype → Object.prototype → null
// (new Dog()).__proto__ → Dog.prototype
```

Each `JSObject` instance has a `prototype` field (its `[[Prototype]]` internal slot).
Method resolution walks this chain.

### 6.2 Performance: Inline Caching (IC)

For frequently accessed properties, the runtime supports inline caching:

```csharp
// CallSite<T> from System.Runtime.CompilerServices
// Each property access compiles to a call site that caches the shape + offset

// Instead of:
//   obj.Get("x")  // dictionary lookup every time

// The emitter generates:
//   CallSite<Func<CallSite, JSValue, JSValue>>.Create(
//       JSGetMemberBinder.Get("x")
//   )
```

The `System.Dynamic` DLR infrastructure is leveraged for this — see spec 12
(Optimization) for details.

---

## 7. Error Handling

JavaScript exceptions are implemented as .NET exceptions:

```csharp
public class JSException : Exception
{
    public JSValue ErrorValue { get; }

    public JSException(JSValue value) : base(value.ToStringJS())
    {
        ErrorValue = value;
    }
}

// throw "hello" → throw new JSException(new JSString("hello"))
// throw new Error("msg") → throw new JSException(errorObj)
```

ES error types map to JSError subtypes:

| ES Error | TsClr Runtime Class |
|----------|-------------------|
| `Error` | `JSError` |
| `TypeError` | `JSTypeError : JSError` |
| `RangeError` | `JSRangeError : JSError` |
| `ReferenceError` | `JSReferenceError : JSError` |
| `SyntaxError` | `JSSyntaxError : JSError` |
| `URIError` | `JSURIError : JSError` |
| `EvalError` | `JSEvalError : JSError` |
| `AggregateError` | `JSAggregateError : JSError` |
| `SuppressedError` | `JSSuppressedError : JSError` |

`try/catch/finally` maps directly to CIL `.try`/`catch`/`finally` blocks:

```
.try
{
    // try body
    leave END_TRY
}
catch [TsClr.Runtime]JSException
{
    // catch (e) — extract e.ErrorValue, bind to catch param
    callvirt instance class [TsClr.Runtime]JSValue [TsClr.Runtime]JSException::get_ErrorValue()
    stloc.s catchVar
    // catch body
    leave END_TRY
}
finally
{
    // finally body
    endfinally
}
END_TRY:
```

**Important:** JavaScript's `throw` can throw any value (not just Error objects).
The `JSException` wrapper handles this — `ErrorValue` can be any `JSValue`.

---

## 8. Module Records and Loading

### 8.1 Module Record

Each compiled module registers a `ModuleRecord` with the runtime:

```csharp
public class ModuleRecord
{
    public string SpecifierKey { get; }      // e.g., "./src/utils"
    public ModuleStatus Status { get; set; } // Unlinked → Linking → Linked → Evaluating → Evaluated
    public JSValue? Namespace { get; }       // The module namespace object
    public Action InitializeExports { get; } // Sets up export bindings
    public Action Evaluate { get; }          // Runs module body (top-level code)

    // Import/export bindings
    public Dictionary<string, Func<JSValue>> ExportGetters { get; }
    public List<ImportEntry> Imports { get; }
}

public enum ModuleStatus { Unlinked, Linking, Linked, Evaluating, Evaluated, Error }
```

### 8.2 Module Initialization Order

Modules are initialized in post-order DFS of the import graph (per ES spec §16.2.1.5.2):

```
// If A imports B and C, B imports D:
// Initialization order: D → B → C → A
```

Circular imports are handled via the ES live-binding mechanism — export getters
return the current value at the time of access, which may be `undefined` if the
exporting module hasn't finished evaluating.

---

## 9. Compiled Assembly Entry Point

The compiler generates a synthetic entry point:

```
.class public auto ansi beforefieldinit '<TsClr>Program'
    extends [System.Runtime]System.Object
{
    .method public hidebysig static void Main(string[] args) cil managed
    {
        .entrypoint

        // 1. Initialize the TsClr realm
        call class [TsClr.Runtime]Realm [TsClr.Runtime]Realm::Create(...)

        // 2. Register all compiled module records
        call void [MyApp]'<TsClr>ModuleRegistry'::RegisterAll()

        // 3. Initialize and evaluate the entry module
        ldstr "./src/index"
        call void [TsClr.Runtime]ModuleLoader::EvaluateEntryModule(string)

        // 4. Run the event loop (if async work is pending)
        call void [TsClr.Runtime]EventLoop::RunUntilComplete()

        ret
    }
}
```
