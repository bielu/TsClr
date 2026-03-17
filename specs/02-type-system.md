# 02 — Type System Mapping

---

## 1. The Fundamental Challenge

JavaScript is dynamically typed with prototype-based inheritance. The .NET CLR is
statically typed with class-based inheritance. TsClr bridges this gap with a dual
strategy:

1. **Dynamic path** — Values flow as `JSValue` (a tagged union / discriminated type).
   All operations go through runtime dispatch that faithfully implements ES semantics.
2. **Static path** — Where TypeScript's type system provides guarantees, values are
   represented as native CLR types (unboxed `int32`, `double`, `string`, etc.) and
   operations compile to direct CIL instructions.

The compiler decides per-expression which path to use based on the TypeScript type
of that expression.

---

## 2. Runtime Type Hierarchy

All JavaScript values at runtime are represented by the `JSValue` type and its subtypes.
This hierarchy lives in **`TsClr.Runtime.dll`**.

```
                        JSValue (abstract class)
                           │
           ┌───────────────┼───────────────────────┐
           │               │                       │
      JSNumber        JSString              JSObject
      (double)        (string)                 │
           │               │           ┌───────┼────────┐
      JSBigInt        JSSymbol     JSArray  JSFunction  JSRegExp
                                       │       │
                                  JSTypedArray  │
                                       │   JSBoundFunction
                                  (Int8Array,   │
                                   Uint8Array,  JSAsyncFunction
                                   Float64Array,│
                                   etc.)   JSGeneratorFunction
                                               │
                                          JSProxyObject
                                               │
                                          JSPromiseObject

  Singletons (no subtype — fields on JSValue):
      JSUndefined    JSNull    JSBoolean (true / false)
```

### 2.1 Value Representation Strategy

Two value representation strategies are viable. The choice impacts performance
characteristics throughout the runtime:

**Option A: Class Hierarchy (recommended for v1)**

JSValue is an abstract class. Primitives (JSNumber, JSString, JSBoolean) are
heap-allocated subtypes. Simple, correct, and compatible with .NET's GC. This
is the approach used by Jint (the .NET JS interpreter).

**Option B: NaN-Tagged Value Struct (future optimization)**

Inspired by IronJS and SpiderMonkey: a 16-byte `[StructLayout(LayoutKind.Explicit)]`
struct that overlays a `double` with a reference pointer and tag bits. Exploits
IEEE 754 NaN bit patterns to encode type information without heap allocation for
primitives. This eliminates GC pressure for numeric code but adds complexity to
all code paths.

```csharp
// IronJS-style NaN-tagged struct (for reference):
[StructLayout(LayoutKind.Explicit)]
public struct BoxedValue {
    [FieldOffset(0)] public object   Clr;     // reference types
    [FieldOffset(0)] public JSObject Object;
    [FieldOffset(8)] public double   Number;  // overlaps tag on NaN
    [FieldOffset(8)] public bool     Bool;
    [FieldOffset(12)] public uint    Tag;     // type discriminator
    [FieldOffset(14)] public ushort  Marker;  // NaN detection
}
```

For v1, Option A (class hierarchy) is selected for correctness and simplicity.
Option B can be introduced as an optimization in a later version, replacing the
representation behind the same API.

### 2.2 JSValue — The Root

```csharp
// Pseudo-C# for specification (actual implementation is in CIL)
public abstract class JSValue
{
    // === Type tag (for fast switching) ===
    public abstract JSType Type { get; }

    // === Abstract conversion operations (ES spec §7.1) ===
    public abstract JSValue ToPrimitive(string hint = "default");
    public abstract bool    ToBoolean();
    public abstract double  ToNumber();
    public abstract string  ToStringJS();         // JS ToString, not .NET ToString
    public abstract JSValue ToObject();
    public abstract JSBigInt? ToBigInt();

    // === Property access (ES spec §7.3) ===
    public abstract JSValue Get(JSValue propertyKey);
    public abstract bool    Set(JSValue propertyKey, JSValue value);
    public abstract bool    Delete(JSValue propertyKey);
    public abstract bool    Has(JSValue propertyKey);
    public abstract JSValue[] OwnPropertyKeys();
    public abstract PropertyDescriptor? GetOwnProperty(JSValue key);
    public abstract bool DefineOwnProperty(JSValue key, PropertyDescriptor desc);

    // === Operators ===
    public static JSValue operator +(JSValue a, JSValue b) => JSRuntime.Add(a, b);
    public static JSValue operator -(JSValue a, JSValue b) => JSRuntime.Subtract(a, b);
    public static JSValue operator *(JSValue a, JSValue b) => JSRuntime.Multiply(a, b);
    public static JSValue operator /(JSValue a, JSValue b) => JSRuntime.Divide(a, b);
    // ... etc. for all ES operators

    // === Call / Construct ===
    public virtual JSValue Call(JSValue thisArg, JSValue[] args)
        => throw new JSTypeError($"{ToStringJS()} is not a function");

    public virtual JSValue Construct(JSValue[] args, JSValue newTarget)
        => throw new JSTypeError($"{ToStringJS()} is not a constructor");

    // === Identity ===
    public static readonly JSValue Undefined = JSUndefined.Instance;
    public static readonly JSValue Null = JSNull.Instance;
    public static readonly JSValue True = JSBoolean.True;
    public static readonly JSValue False = JSBoolean.False;
}

public enum JSType : byte
{
    Undefined = 0,
    Null = 1,
    Boolean = 2,
    Number = 3,
    String = 4,
    Symbol = 5,
    BigInt = 6,
    Object = 7
}
```

### 2.2 JSObject — The Prototype-Chain Object

```csharp
public class JSObject : JSValue
{
    // Internal slots
    protected JSValue? prototype;                    // [[Prototype]]
    protected Dictionary<JSValue, PropertyDescriptor> properties;  // own properties
    protected bool extensible = true;                // [[Extensible]]

    // Prototype chain lookup
    public override JSValue Get(JSValue key)
    {
        var desc = GetOwnProperty(key);
        if (desc != null)
        {
            if (desc.IsDataDescriptor) return desc.Value;
            if (desc.Get != null) return desc.Get.Call(this, Array.Empty<JSValue>());
            return JSValue.Undefined;
        }
        if (prototype == null || prototype == JSValue.Null) return JSValue.Undefined;
        return prototype.Get(key);   // walk the chain
    }

    // ... full ES [[Get]], [[Set]], [[Delete]], [[HasProperty]], etc.
}
```

### 2.3 JSFunction

```csharp
public class JSFunction : JSObject
{
    // [[Call]] implementation — a CLR delegate
    internal Func<JSValue, JSValue[], JSValue> callTarget;

    // [[Construct]] implementation (if constructable)
    internal Func<JSValue[], JSValue, JSValue>? constructTarget;

    // Function metadata
    public string Name { get; }
    public int Length { get; }           // formal parameter count

    // Closure environment
    internal ClosureEnvironment? closureEnv;

    public override JSValue Call(JSValue thisArg, JSValue[] args)
        => callTarget(thisArg, args);
}
```

---

## 3. TypeScript Type → CLR Type Mapping

### 3.1 Static Path Mappings

When the compiler can prove the type statically, it uses native CLR types:

| TypeScript Type | CLR Type (static path) | CIL Type | Notes |
|----------------|----------------------|----------|-------|
| `number` | `System.Double` | `float64` | IEEE 754 double (matches JS semantics) |
| `number` (integer context) | `System.Int32` | `int32` | Optimization: when value is provably integral and in i32 range |
| `string` | `System.String` | `string` | Direct mapping; .NET strings are UTF-16 like JS |
| `boolean` | `System.Boolean` | `bool` | |
| `bigint` | `System.Numerics.BigInteger` | `valuetype` | |
| `null` | `JSNull` | `class` | Singleton |
| `undefined` | `JSUndefined` | `class` | Singleton |
| `void` (return) | `void` | `void` | |
| `symbol` | `JSSymbol` | `class` | |
| `never` | *unreachable* | — | Emits `throw` or no code |
| `unknown` | `JSValue` | `class` | Always dynamic path |
| `any` | `JSValue` | `class` | Always dynamic path |
| `T[]` (where T is static) | `JSArray<T>` | `class` | Generic optimized array |
| `T[]` (where T is dynamic) | `JSArray` | `class` | Standard JS array |
| Tuple `[A, B, C]` | `JSArray` | `class` | No CLR tuple optimization (JS arrays are mutable) |
| `Record<string, V>` | `JSObject` | `class` | Plain object with dynamic properties |
| Object literal type `{ x: number, y: string }` | `JSObject` or optimized hidden class | `class` | See §3.3 |
| Union `A \| B` | `JSValue` | `class` | Except narrow cases (see §3.2) |
| Intersection `A & B` | `JSValue` or narrowed | `class` | |
| Enum (numeric) | `System.Int32` | `int32` | |
| Enum (string) | `System.String` | `string` | |
| `Promise<T>` | `JSPromiseObject` | `class` | Wraps `Task<JSValue>` internally |

### 3.2 Union Type Optimization

Narrow unions of primitives can be optimized:

| Union | CLR Representation | Strategy |
|-------|-------------------|----------|
| `number \| undefined` | `Nullable<double>` | Use CLR nullable |
| `string \| null` | `string?` (nullable ref) | CLR null = JS null |
| `string \| number` | `JSValue` | Too different; dynamic path |
| `true \| false` | `bool` | Boolean optimization |
| Literal union `"a" \| "b" \| "c"` | `string` | Just a string |
| Discriminated union `{ kind: "a", ... } \| { kind: "b", ... }` | `JSValue` with tag check | Dynamic, but narrowing uses the tag |

### 3.3 Object Shape Optimization (Hidden Classes)

For object literal types with known static shapes, the compiler MAY generate a
specialized CLR class:

```typescript
// Source:
const point: { x: number; y: number } = { x: 1, y: 2 };

// Instead of a JSObject with dynamic property map, the compiler MAY emit:
// .class private sealed auto ansi 'Shape$_x_y' extends TsClr.Runtime.JSObject
// {
//     .field public float64 x
//     .field public float64 y
// }
```

This is an **optimization**, not a semantic requirement. The object must still
behave as a JS object (prototype chain, dynamic property add/delete, etc.) — the
hidden class just makes the common case fast.

### 3.4 Static Path Decision Rules

The compiler uses this decision tree per expression:

```
Is the TypeScript type of this expression...
│
├── a primitive type (number, string, boolean, bigint)?
│   ├── Yes: Can the expression's value be proven non-nullable?
│   │   ├── Yes → STATIC PATH (use CLR primitive)
│   │   └── No  → STATIC PATH with nullable CLR type
│   └── No ↓
│
├── `any`, `unknown`, or a complex union?
│   └── Yes → DYNAMIC PATH (use JSValue)
│
├── a class/interface type defined in TS source?
│   └── → The class compiles to a CLR class extending JSObject.
│       Method calls on known types can be direct (static path).
│       Property access on structural types uses dynamic path.
│
├── a function type?
│   └── → JSFunction (dynamic path for calls, but known-arity
│         calls can be optimized to direct delegate invocation)
│
├── a clr: imported type?
│   └── → STATIC PATH: use the actual CLR type directly
│
└── otherwise → DYNAMIC PATH (JSValue)
```

---

## 4. Type Coercion Nodes

The IR makes all type coercions explicit. The emitter generates the corresponding
CIL. These implement the ES abstract operations from §7.1 of the spec:

| IR Node | ES Operation | Static Implementation | Dynamic Implementation |
|---------|-------------|----------------------|----------------------|
| `ToNumber(expr)` | ES §7.1.4 | No-op (already double/int32) | `JSRuntime.ToNumber(JSValue)` |
| `ToString(expr)` | ES §7.1.17 | `Double.ToString()` or no-op | `JSRuntime.ToString(JSValue)` |
| `ToBoolean(expr)` | ES §7.1.2 | Literal rules per type | `JSRuntime.ToBoolean(JSValue)` |
| `ToObject(expr)` | ES §7.1.18 | Box primitive | `JSRuntime.ToObject(JSValue)` |
| `ToPrimitive(expr)` | ES §7.1.1 | No-op (already primitive) | `JSRuntime.ToPrimitive(JSValue, hint)` |
| `ToPropertyKey(expr)` | ES §7.1.19 | No-op if string/symbol | `JSRuntime.ToPropertyKey(JSValue)` |
| `ToInt32(expr)` | ES §7.1.6 | `(int)(double)` | `JSRuntime.ToInt32(JSValue)` |
| `ToUint32(expr)` | ES §7.1.7 | `(uint)(double)` | `JSRuntime.ToUint32(JSValue)` |
| `Boxing(expr)` | *TsClr internal* | Wrap primitive in JSValue | — |
| `Unboxing(expr, T)` | *TsClr internal* | Extract T from JSValue | — |

### 4.1 Boxing / Unboxing at Path Boundaries

When a value crosses from static to dynamic path (or vice versa), boxing/unboxing
instructions are inserted:

```typescript
// Source:
function add(a: number, b: number): number { return a + b; }
const result: any = add(1, 2);   // static → dynamic
const x: number = result as number;  // dynamic → static

// IR pseudocode:
// add() is static path: int32 → int32
// result = Boxing(Call(add, 1, 2))   // wrap int32 in JSNumber
// x = Unboxing(result, int32)         // extract int32 from JSNumber (with runtime check)
```

---

## 5. The `typeof` Operator

JavaScript's `typeof` must return specific strings. On the static path, the compiler
can constant-fold these:

| TypeScript type | `typeof` result | Static resolution |
|----------------|----------------|-------------------|
| `number` | `"number"` | Constant `"number"` |
| `string` | `"string"` | Constant `"string"` |
| `boolean` | `"boolean"` | Constant `"boolean"` |
| `bigint` | `"bigint"` | Constant `"bigint"` |
| `symbol` | `"symbol"` | Constant `"symbol"` |
| `undefined` | `"undefined"` | Constant `"undefined"` |
| `null` | `"object"` | Constant `"object"` (yes, this is correct per ES spec) |
| Function type | `"function"` | Constant `"function"` |
| Any object | `"object"` | Constant `"object"` |
| `any` / `unknown` | *runtime check* | `JSRuntime.TypeOf(JSValue)` → string |

---

## 6. Equality Semantics

| Operation | Static Path (both operands typed) | Dynamic Path |
|-----------|----------------------------------|-------------|
| `===` | CLR `ceq` or `String.Equals` | `JSRuntime.StrictEquals(JSValue, JSValue)` |
| `!==` | CLR `ceq` + negate | `!JSRuntime.StrictEquals(...)` |
| `==` | **Must implement ES abstract equality** — even on static path if types differ | `JSRuntime.AbstractEquals(JSValue, JSValue)` |
| `!=` | Negate of `==` | `!JSRuntime.AbstractEquals(...)` |

**Critical:** `==` is not just CLR equality. It has a complex coercion algorithm
(ES §7.2.15) that must be faithfully implemented. The static path can only use
direct `ceq` when both operands have the same primitive type.

---

## 7. CLR Type Projections (for clr: imports)

When TypeScript code imports CLR types via `clr:`, the compiler creates a
**type projection** that maps CLR types to TypeScript's type system:

| CLR Type | TypeScript Projection |
|----------|----------------------|
| `System.Int32`, `System.Int64`, `System.Double`, etc. | `number` |
| `System.String` | `string` |
| `System.Boolean` | `boolean` |
| `System.Void` | `void` |
| `System.Object` | `any` |
| `Nullable<T>` | `T \| null` |
| `Task<T>` | `Promise<T>` |
| `Task` | `Promise<void>` |
| `IEnumerable<T>` | `Iterable<T>` |
| `IAsyncEnumerable<T>` | `AsyncIterable<T>` |
| `Action<T1, T2>` | `(a: T1, b: T2) => void` |
| `Func<T1, T2, TResult>` | `(a: T1, b: T2) => TResult` |
| Arrays `T[]` | `T[]` |
| `Dictionary<K, V>` | `Map<K, V>` |
| `List<T>` | `T[]` (projected as JS array) |
| Any class `Foo` | `class Foo { ... }` with projected members |
| Enums | TypeScript enums |
| Interfaces | TypeScript interfaces |

See [07-clr-interop.md](./07-clr-interop.md) for the full projection specification.
