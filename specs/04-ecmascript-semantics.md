# 04 — ECMAScript Semantics

This document specifies how every ECMAScript 2026 language feature is implemented
on the CLR. It follows the ECMA-262 specification structure.

---

## 1. Scope

This spec covers **all** ES2026 language features plus Stage 3+ TC39 proposals
that TypeScript 7.0 supports. Features are organized by ECMA-262 section.

---

## 2. Lexical Environments (ES §9.1)

### 2.1 Environment Records

ES environment records map to TsClr constructs as follows:

| ES Environment Record | TsClr Implementation |
|-----------------------|--------------------|
| Declarative Environment Record | Local variables in CIL method, or fields on closure env class |
| Object Environment Record | `JSObject` property map (for `with` and global) |
| Function Environment Record | Declarative + `this` binding + `arguments` + `new.target` |
| Global Environment Record | Combination: global `JSObject` for var/function, declarative for let/const |
| Module Environment Record | Static fields on module class + export getters |

### 2.2 Variable Declarations

| Declaration | TDZ? | Scope | CIL Implementation |
|------------|------|-------|--------------------|
| `var` | No | Function | CIL local or closure env field; initialized to `undefined` at function entry |
| `let` | Yes | Block | CIL local or closure env field; TDZ check emitted before first use |
| `const` | Yes | Block | Same as `let` but assignment after init is compile-time error |
| `function` | No | Function (hoisted) | Hoisted to function entry; initialized immediately |
| `class` | Yes | Block | Similar to `let`; class binding is in TDZ until class definition |

**Temporal Dead Zone (TDZ)** implementation:

```
// For let/const in dynamic or mixed contexts:
// Each TDZ variable has an associated boolean flag

.locals init (
    class [TsClr.Runtime]JSValue myVar,
    bool myVar$initialized
)

// Before first assignment:
//   if (!myVar$initialized) throw new JSReferenceError("...")
ldloc myVar$initialized
brtrue ACCESS_OK
ldstr "Cannot access 'myVar' before initialization"
newobj instance void [TsClr.Runtime]JSReferenceError::.ctor(string)
throw
ACCESS_OK:
ldloc myVar

// On initialization:
//   myVar = value; myVar$initialized = true;
stloc myVar
ldc.i4.1
stloc myVar$initialized
```

For the static path where the compiler can prove no TDZ violation occurs (e.g.,
`const x = 5; console.log(x);`), the TDZ check is elided.

### 2.3 Hoisting

The compiler reorders within the IR:

1. `function` declarations are moved to the top of the enclosing function and
   initialized immediately.
2. `var` declarations are hoisted (initialized to `undefined`), but their
   assignments stay in place.
3. `let`/`const`/`class` declarations are NOT hoisted — TDZ applies.

```typescript
// Source:
console.log(a);   // undefined (var hoisting)
console.log(b);   // ReferenceError (TDZ)
var a = 1;
let b = 2;

// IR lowers to:
var a = undefined;    // hoisted
// TDZ flag for b = false
console.log(a);       // → undefined
console.log(b);       // → TDZ check fails → throw ReferenceError
a = 1;
b = 2;                // TDZ flag → true
```

---

## 3. `this` Binding (ES §9.2.1.2)

### 3.1 Rules

| Context | `this` value | Implementation |
|---------|-------------|---------------|
| Global code (sloppy) | Global object | `Realm.GlobalObject` |
| Global code (strict) | `undefined` | `JSValue.Undefined` |
| Method call `obj.f()` | `obj` | Passed as first argument to function |
| Standalone call `f()` (sloppy) | Global object | Default in function prologue |
| Standalone call `f()` (strict) | `undefined` | `JSValue.Undefined` |
| Arrow function | Lexical `this` | Captured from enclosing scope via closure env |
| `new F()` | New object | Created by `[[Construct]]`, passed as `this` |
| `f.call(thisArg)` | `thisArg` | Explicit passing |
| `f.bind(thisArg)` | `thisArg` | `JSBoundFunction` |
| Class constructor | New instance | Created by `[[Construct]]` |
| Class method | Instance | Passed as receiver |
| Class static method | Class itself | Passed as receiver |

### 3.2 CIL Implementation

All user functions receive `this` as an explicit parameter:

```
// function greet() { return this.name; }
//
// Compiles to:
.method public hidebysig static class [TsClr.Runtime]JSValue
    'greet'(
        class [TsClr.Runtime]JSValue 'this',      // explicit this parameter
        class [TsClr.Runtime]JSValue[] arguments   // rest of arguments
    ) cil managed
{
    ldarg.0                                         // load this
    ldstr "name"
    callvirt instance class [TsClr.Runtime]JSValue
        [TsClr.Runtime]JSValue::Get(class [TsClr.Runtime]JSValue)
    ret
}
```

Arrow functions capture `this` from the enclosing closure environment instead:

```
// Closure env includes: field JSValue thisCapture
// Arrow function loads this from env.thisCapture instead of its own arg
```

---

## 4. Functions (ES §10)

### 4.1 Function Kinds

| Kind | Constructable? | `this` | `arguments` | CIL Mapping |
|------|---------------|--------|------------|-------------|
| Function declaration | Yes | Dynamic | Yes | Static method + JSFunction wrapper |
| Function expression | Yes | Dynamic | Yes | Same |
| Arrow function | No | Lexical | No | Static method + closure env capture |
| Method | No | Dynamic | Yes (sloppy) | Static method |
| Generator function | No | Dynamic | Yes | State machine class |
| Async function | No | Dynamic | Yes | State machine class (Task-based) |
| Async generator | No | Dynamic | Yes | Combined state machine |
| Class constructor | Only via `new` | New instance | Yes | Constructor method |

### 4.2 The `arguments` Object

In sloppy mode, `arguments` is an exotic array-like object. In strict mode,
it's a plain object snapshot.

```typescript
// Sloppy mode:
function f(a, b) {
    arguments[0] = 99;  // mutates `a` too!
    return a;            // returns 99
}

// Implementation: arguments and named params alias the same closure env fields
```

```typescript
// Strict mode:
function f(a, b) {
    "use strict";
    arguments[0] = 99;  // does NOT mutate `a`
    return a;            // returns original value
}

// Implementation: arguments is a snapshot copy
```

### 4.3 Default Parameters

```typescript
function f(a, b = a + 1, c = b * 2) { ... }

// Lowered to:
function f(a, b, c) {
    if (b === undefined) b = a + 1;
    if (c === undefined) c = b * 2;
    ...
}
```

### 4.4 Rest Parameters

```typescript
function f(first, ...rest) { ... }

// CIL: rest is constructed from the arguments array after the first param
// Static path: if types are known, can use JSArray<T> directly
```

---

## 5. Classes (ES §15)

### 5.1 Class → CIL Class

ES classes compile to CIL classes that extend `JSObject`:

```typescript
class Animal {
    name: string;

    constructor(name: string) {
        this.name = name;
    }

    speak(): string {
        return `${this.name} makes a noise.`;
    }
}

class Dog extends Animal {
    constructor(name: string) {
        super(name);
    }

    speak(): string {
        return `${this.name} barks.`;
    }
}
```

Compiles to:

```
.class public auto ansi beforefieldinit 'Animal'
    extends [TsClr.Runtime]JSObject
{
    // The constructor as a CLR method
    .method public hidebysig instance void .ctor(
        class [TsClr.Runtime]JSValue name
    ) cil managed
    {
        // Call base JSObject constructor
        ldarg.0
        call instance void [TsClr.Runtime]JSObject::.ctor()

        // this.name = name  (set as JS property)
        ldarg.0
        ldstr "name"
        ldarg.1
        callvirt instance bool [TsClr.Runtime]JSObject::Set(
            class [TsClr.Runtime]JSValue, class [TsClr.Runtime]JSValue)
        pop
        ret
    }

    // speak() method — also registered on Animal.prototype
    .method public hidebysig instance class [TsClr.Runtime]JSValue
        'speak'() cil managed
    {
        // Template literal: `${this.name} makes a noise.`
        ldarg.0
        ldstr "name"
        callvirt instance class [TsClr.Runtime]JSValue
            [TsClr.Runtime]JSValue::Get(class [TsClr.Runtime]JSValue)
        ldstr " makes a noise."
        call string [System.Runtime]System.String::Concat(object, string)
        // wrap in JSString
        newobj instance void [TsClr.Runtime]JSString::.ctor(string)
        ret
    }
}

.class public auto ansi beforefieldinit 'Dog'
    extends Animal
{
    // Dog extends Animal in both CLR class hierarchy AND JS prototype chain
    // ...
}
```

**Dual inheritance:** The CLR class hierarchy mirrors the JS prototype chain.
`Dog extends Animal` in TypeScript becomes both:
- CLR: `.class Dog extends Animal` (for method dispatch)
- JS: `Dog.prototype.__proto__ === Animal.prototype` (for dynamic property lookup)

### 5.2 Private Fields (`#private`)

ES private fields use `WeakMap` semantics (inaccessible outside the class).
On CLR, they compile to actual `private` CLR fields:

```typescript
class Counter {
    #count = 0;
    increment() { this.#count++; }
    get value() { return this.#count; }
}
```

```
.class public auto ansi 'Counter' extends [TsClr.Runtime]JSObject
{
    .field private float64 '#count'     // CLR private = ES private
    // ...
}
```

The CLR's access control naturally enforces the ES private semantics.

### 5.3 Static Class Features

Static methods and fields compile to CIL `static` members:

```typescript
class Config {
    static defaultTimeout = 3000;
    static create() { return new Config(); }
}
```

```
.class public auto ansi 'Config' extends [TsClr.Runtime]JSObject
{
    .field public static float64 defaultTimeout

    .method public hidebysig static class [TsClr.Runtime]JSValue
        'create'() cil managed
    { /* ... */ }

    // Static initializer (called during class registration)
    .method private hidebysig static void .cctor() cil managed
    {
        ldc.r8 3000.0
        stsfld float64 Config::defaultTimeout
        ret
    }
}
```

### 5.4 Computed Property Names

```typescript
const key = "hello";
class Foo {
    [key]() { return "world"; }
}
```

Computed property names require runtime method registration on the prototype
rather than compile-time method definition:

```
// In the class initialization code:
// Foo.prototype[key] = function() { return "world"; }
```

### 5.5 `extends` Expressions

```typescript
class Foo extends getMixin(Base) { }
```

When the superclass is a runtime expression, the compiler emits code that:
1. Evaluates the expression.
2. Validates it's a constructor.
3. Sets up the prototype chain dynamically.
4. Uses `JSRuntime.CreateClassWithDynamicSuper(...)`.

---

## 6. Iteration Protocols (ES §7.4, §14.7, §27.1)

### 6.1 `for...of`

```typescript
for (const item of iterable) {
    process(item);
}
```

Lowers to:

```
// IR pseudocode:
const iterator = iterable[Symbol.iterator]();
let result = iterator.next();
while (!result.done) {
    const item = result.value;
    process(item);
    result = iterator.next();
}
```

CIL emission uses `.try`/`finally` to call `iterator.return()` on early exit
(break, throw, return).

### 6.2 `for...in`

```typescript
for (const key in obj) {
    console.log(key);
}
```

Walks the prototype chain, enumerating all enumerable string-keyed properties.
Implementation: `JSRuntime.EnumerateProperties(obj)` returns an iterator.

### 6.3 Generators

```typescript
function* range(start, end) {
    for (let i = start; i < end; i++) {
        yield i;
    }
}
```

Generators compile to a **state machine class**:

```
.class private sealed auto ansi 'StateMachine$range'
    extends [TsClr.Runtime]JSObject
    implements [TsClr.Runtime]IJSIterator
{
    .field private int32 state          // Current state (0, 1, 2, ...)
    .field private float64 start        // parameters
    .field private float64 end
    .field private float64 i            // local variables (promoted to fields)

    .method public hidebysig instance class [TsClr.Runtime]JSValue
        'MoveNext'(class [TsClr.Runtime]JSValue sentValue) cil managed
    {
        // Switch on state:
        //   state 0: initialize, i = start, goto state 1
        //   state 1: if i < end, yield i (return {value: i, done: false}), state = 1
        //            else return {value: undefined, done: true}
        // ...
    }
}
```

### 6.4 Async Generators

Combine the generator state machine with Task-based async. Each `yield` and `await`
is a suspension point.

---

## 7. Destructuring (ES §13.15.5)

All destructuring patterns are lowered to explicit property/element accesses:

```typescript
// Object destructuring:
const { a, b: renamed, c = defaultVal, ...rest } = obj;
// →
const a = obj.a;
const renamed = obj.b;
const c = obj.c !== undefined ? obj.c : defaultVal;
const rest = JSRuntime.ObjectRestProperties(obj, ["a", "b", "c"]);

// Array destructuring:
const [x, y, ...remaining] = arr;
// →
const iter = arr[Symbol.iterator]();
const x = iter.next().value;
const y = iter.next().value;
const remaining = [...iter];  // collect rest via iteration

// Nested destructuring:
const { a: { b: { c } } } = obj;
// →
const c = obj.a.b.c;
```

---

## 8. Spread Operator (ES §13.2.4, §13.3.4)

```typescript
// Array spread:
const arr = [1, ...other, 3];
// → JSRuntime.ArraySpread([JSNumber(1)], other, [JSNumber(3)])

// Object spread:
const obj = { a: 1, ...other, b: 2 };
// → JSRuntime.ObjectSpread({a: 1}, other, {b: 2})

// Function call spread:
f(...args);
// → f.Call(thisArg, JSRuntime.SpreadArguments(args))
```

---

## 9. Optional Chaining and Nullish Coalescing (ES §13.5.7, §13.12)

```typescript
const value = a?.b?.c?.d;
```

Lowers to:

```
// IR:
let $temp = a;
if ($temp == null) goto RESULT_UNDEFINED;
$temp = $temp.b;
if ($temp == null) goto RESULT_UNDEFINED;
$temp = $temp.c;
if ($temp == null) goto RESULT_UNDEFINED;
result = $temp.d;
goto END;
RESULT_UNDEFINED:
result = undefined;
END:
```

CIL: chain of `brfalse` / `brtrue` instructions with null checks.

```typescript
const x = a ?? b;
```

Lowers to: `a !== null && a !== undefined ? a : b`

---

## 10. Proxy and Reflect (ES §28)

`Proxy` is implemented as a subclass of `JSObject` that overrides all internal
methods to delegate to handler traps:

```csharp
public class JSProxy : JSObject
{
    private JSObject target;
    private JSObject handler;

    public override JSValue Get(JSValue key)
    {
        var trap = handler.Get(new JSString("get"));
        if (trap == JSValue.Undefined)
            return target.Get(key);     // no trap → forward to target
        return trap.Call(handler, new[] { target, key, this });
    }

    // Override Set, Has, Delete, OwnPropertyKeys, GetOwnProperty,
    // DefineOwnProperty, Call, Construct, GetPrototypeOf, SetPrototypeOf,
    // IsExtensible, PreventExtensions, Apply
}
```

`Reflect` methods are static methods that invoke the corresponding internal
operations directly.

---

## 11. Regular Expressions (ES §22.2)

Regular expressions compile to a `JSRegExp` that wraps .NET's `System.Text.RegularExpressions.Regex`
with ES-specific flag handling:

| ES Flag | .NET Equivalent | Notes |
|---------|----------------|-------|
| `g` (global) | Manual `lastIndex` tracking | .NET has no global flag |
| `i` (ignoreCase) | `RegexOptions.IgnoreCase` | |
| `m` (multiline) | `RegexOptions.Multiline` | |
| `s` (dotAll) | `RegexOptions.Singleline` | |
| `u` (unicode) | Default in .NET | .NET is already Unicode-aware |
| `y` (sticky) | Manual position anchoring | |
| `d` (hasIndices) | Capture group index extraction | |
| `v` (unicodeSets) | Custom implementation needed | .NET lacks set notation for character classes |

**Important divergences:** ES regex and .NET regex have different syntax in some areas
(lookbehind limits, named groups syntax, etc.). The runtime includes a regex
transpiler that converts ES regex syntax to .NET regex syntax.

---

## 12. Symbols (ES §6.1.7, §20.4)

Symbols are implemented as unique opaque identity objects:

```csharp
public class JSSymbol : JSValue
{
    private static long nextId = 0;
    private readonly long id;
    private readonly string? description;

    public JSSymbol(string? description = null)
    {
        this.id = Interlocked.Increment(ref nextId);
        this.description = description;
    }

    // Symbol.for() uses a global registry
    private static readonly Dictionary<string, JSSymbol> GlobalRegistry = new();

    public static JSSymbol For(string key)
    {
        if (!GlobalRegistry.TryGetValue(key, out var symbol))
        {
            symbol = new JSSymbol(key);
            GlobalRegistry[key] = symbol;
        }
        return symbol;
    }

    // Symbol.keyFor() reverses the lookup
}
```

Well-known symbols (`Symbol.iterator`, `Symbol.toPrimitive`, etc.) are pre-allocated
singletons in the runtime.

---

## 13. WeakRef and FinalizationRegistry (ES §26.1, §26.2)

These map naturally to .NET's GC:

```csharp
public class JSWeakRef : JSObject
{
    private WeakReference<JSObject> target;

    public JSValue Deref()
    {
        if (target.TryGetTarget(out var obj))
            return obj;
        return JSValue.Undefined;
    }
}

public class JSFinalizationRegistry : JSObject
{
    // Uses ConditionalWeakTable + GC callbacks to invoke cleanup callbacks
}
```

---

## 14. `with` Statement (Annex B, Sloppy Mode Only)

The `with` statement is only supported in sloppy mode. It creates an object
environment record wrapping the given object:

```typescript
with (obj) {
    console.log(x);   // looks up x on obj first, then enclosing scope
}
```

Implementation: All identifier lookups within the `with` block first check
`obj.Has(key)` before falling back to the normal scope chain. This is
inherently slow and cannot be optimized on the static path.

**Note:** In strict mode (and all ES modules), `with` is a syntax error.
The compiler reports an error during parsing.

---

## 15. `eval()` (ES §19.2.1)

Direct `eval` is supported but forces the enclosing scope to the dynamic path:

```typescript
function f() {
    let x = 10;
    eval("x = 20");   // can modify local variables!
    console.log(x);   // must be 20
}
```

When the compiler detects `eval()` calls:
1. All variables in the enclosing scope are promoted to a closure environment.
2. The `eval` call is compiled as `JSRuntime.DirectEval(source, closureEnv, realm)`.
3. The runtime invokes a mini-compilation pipeline on the source string.

**Indirect eval** (`(0, eval)(source)`) runs in the global scope and does not
affect local variables.

---

## 16. Tagged Template Literals (ES §13.3.11)

```typescript
function tag(strings: TemplateStringsArray, ...values: any[]) { ... }
const result = tag`hello ${name}, you are ${age} years old`;
```

The compiler emits:
1. A frozen `TemplateStringsArray` (with `.raw` property) — cached per call site.
2. Evaluation of each interpolation expression.
3. Call to the tag function with the template object and interpolated values.

```
// CIL pseudo:
// Load cached template strings array (created once, stored as static field)
ldsfld class [TsClr.Runtime]JSValue 'TemplateCache$1'
// Load each interpolation value
// ...
// Call tag(strings, ...values)
```

---

## 17. Explicit Resource Management (TC39 Stage 3 → `using` / `await using`)

```typescript
using file = openFile("test.txt");
// file[Symbol.dispose]() called at end of block

await using conn = await openConnection();
// conn[Symbol.asyncDispose]() called at end of block
```

Lowers to:

```typescript
// using file = openFile("test.txt");
const file = openFile("test.txt");
try {
    // block body
} finally {
    if (file !== null && file !== undefined) {
        file[Symbol.dispose]();
    }
}
```

`DisposableStack` and `AsyncDisposableStack` are built-in objects in the runtime.

---

## 18. Decorators (TC39 Stage 3, TS 5.0+)

```typescript
@logged
class MyClass {
    @validate
    accessor name: string = "";

    @memoize
    computeValue() { ... }
}
```

Decorators are lowered to function calls per the TC39 decorator spec:

```typescript
// Class decorator:
MyClass = logged(MyClass, {
    kind: "class",
    name: "MyClass",
    addInitializer(fn) { /* ... */ }
}) ?? MyClass;

// Method decorator:
const desc = memoize(MyClass.prototype.computeValue, {
    kind: "method",
    name: "computeValue",
    static: false,
    private: false,
    access: { get() { ... }, set() { ... } },
    addInitializer(fn) { /* ... */ }
});
if (desc !== undefined) {
    Object.defineProperty(MyClass.prototype, "computeValue", { value: desc });
}
```
