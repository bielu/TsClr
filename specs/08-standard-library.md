# 08 — Standard Library (Built-in Objects)

---

## 1. Overview

TsClr implements all ECMAScript 2026 built-in objects as classes within
`TsClr.Runtime.dll`. Each built-in has a constructor function (a `JSFunction`)
and a prototype object.

---

## 2. Implementation Strategy

### 2.1 Native Methods

Built-in methods are implemented as C# methods in `TsClr.Runtime`, exposed to JS
as native functions. They do NOT go through the TsClr compiler — they are hand-written
(or generated) .NET code.

```csharp
// Example: Array.prototype.map implementation
public static JSValue ArrayPrototype_Map(JSValue thisArg, JSValue[] args)
{
    var array = thisArg.ToObject() as JSArray
        ?? throw new JSTypeError("Array.prototype.map called on non-array");
    var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
    var thisCallback = args.Length > 1 ? args[1] : JSValue.Undefined;

    if (!callback.IsCallable())
        throw new JSTypeError("callback is not a function");

    var length = array.Length;
    var result = new JSArray(length);

    for (int i = 0; i < length; i++)
    {
        if (array.HasIndex(i))
        {
            var element = array.GetIndex(i);
            var mapped = callback.Call(thisCallback, new[] {
                element,
                JSNumber.From(i),
                array
            });
            result.SetIndex(i, mapped);
        }
    }

    return result;
}
```

### 2.2 Registration on Prototypes

During realm initialization, each built-in's methods are installed on the
appropriate prototype:

```csharp
// In ArrayConstructor.CreatePrototype():
var proto = new JSObject();
proto.DefineMethod("map", ArrayPrototype_Map, length: 1);
proto.DefineMethod("filter", ArrayPrototype_Filter, length: 1);
proto.DefineMethod("reduce", ArrayPrototype_Reduce, length: 1);
proto.DefineMethod("forEach", ArrayPrototype_ForEach, length: 1);
// ... all Array.prototype methods ...
proto.DefineMethod(Symbol.Iterator, ArrayPrototype_Values, length: 0);
```

---

## 3. Built-in Object Catalog

### 3.1 Object (ES §20.1)

**Constructor:** `Object()`, `new Object()`

**Static methods:**
- `Object.assign(target, ...sources)`
- `Object.create(proto, properties?)`
- `Object.defineProperty(obj, key, descriptor)`
- `Object.defineProperties(obj, descriptors)`
- `Object.entries(obj)` → `[string, any][]`
- `Object.freeze(obj)`
- `Object.fromEntries(iterable)`
- `Object.getOwnPropertyDescriptor(obj, key)`
- `Object.getOwnPropertyDescriptors(obj)`
- `Object.getOwnPropertyNames(obj)`
- `Object.getOwnPropertySymbols(obj)`
- `Object.getPrototypeOf(obj)`
- `Object.groupBy(iterable, callback)` (ES2024)
- `Object.hasOwn(obj, key)` (ES2022)
- `Object.is(a, b)`
- `Object.isExtensible(obj)`
- `Object.isFrozen(obj)`
- `Object.isSealed(obj)`
- `Object.keys(obj)`
- `Object.preventExtensions(obj)`
- `Object.seal(obj)`
- `Object.setPrototypeOf(obj, proto)`
- `Object.values(obj)`

**Prototype methods:**
- `hasOwnProperty(key)`
- `isPrototypeOf(obj)`
- `propertyIsEnumerable(key)`
- `toLocaleString()`
- `toString()` → `"[object Object]"` (or `@@toStringTag`)
- `valueOf()`

### 3.2 Array (ES §23.1)

**Implementation:** `JSArray` uses a .NET `List<JSValue>` for dense elements and
a `Dictionary<uint, JSValue>` for sparse elements. When the array becomes too
sparse (> 50% holes), it switches entirely to dictionary mode.

**Static methods:**
- `Array.from(arrayLike, mapFn?, thisArg?)`
- `Array.isArray(arg)`
- `Array.of(...items)`
- `Array.fromAsync(asyncIterable, mapFn?, thisArg?)` (ES2024)

**Prototype methods (complete list):**
- `at(index)`, `concat(...items)`, `copyWithin(target, start, end?)`,
  `entries()`, `every(callback, thisArg?)`, `fill(value, start?, end?)`,
  `filter(callback, thisArg?)`, `find(callback, thisArg?)`,
  `findIndex(callback, thisArg?)`, `findLast(callback, thisArg?)`,
  `findLastIndex(callback, thisArg?)`, `flat(depth?)`, `flatMap(callback, thisArg?)`,
  `forEach(callback, thisArg?)`, `includes(searchElement, fromIndex?)`,
  `indexOf(searchElement, fromIndex?)`, `join(separator?)`, `keys()`,
  `lastIndexOf(searchElement, fromIndex?)`, `map(callback, thisArg?)`,
  `pop()`, `push(...items)`, `reduce(callback, initialValue?)`,
  `reduceRight(callback, initialValue?)`, `reverse()`, `shift()`,
  `slice(start?, end?)`, `some(callback, thisArg?)`, `sort(compareFn?)`,
  `splice(start, deleteCount?, ...items)`, `toLocaleString()`,
  `toReversed()` (ES2023), `toSorted(compareFn?)` (ES2023),
  `toSpliced(start, deleteCount?, ...items)` (ES2023),
  `toString()`, `unshift(...items)`, `values()`, `with(index, value)` (ES2023),
  `[@@iterator]()` (→ `values()`)

### 3.3 String (ES §22.1)

**Implementation:** `JSString` wraps a .NET `System.String`. Since both JS and .NET
use UTF-16, string data passes through without re-encoding.

**Key methods:**
- All ES2026 String.prototype methods including:
  `at`, `charAt`, `charCodeAt`, `codePointAt`, `concat`, `endsWith`, `includes`,
  `indexOf`, `isWellFormed` (ES2024), `lastIndexOf`, `localeCompare`, `match`,
  `matchAll`, `normalize`, `padEnd`, `padStart`, `repeat`, `replace`, `replaceAll`,
  `search`, `slice`, `split`, `startsWith`, `substring`, `toLocaleLowerCase`,
  `toLocaleUpperCase`, `toLowerCase`, `toUpperCase`, `toWellFormed` (ES2024),
  `trim`, `trimEnd`, `trimStart`, `[@@iterator]()`

**Static methods:** `String.fromCharCode(...)`, `String.fromCodePoint(...)`, `String.raw`

### 3.4 Number (ES §21.1)

**Implementation:** `JSNumber` wraps a `double` (IEEE 754).

**Static properties:** `EPSILON`, `MAX_SAFE_INTEGER`, `MAX_VALUE`, `MIN_SAFE_INTEGER`,
`MIN_VALUE`, `NaN`, `NEGATIVE_INFINITY`, `POSITIVE_INFINITY`

**Static methods:** `isFinite`, `isInteger`, `isNaN`, `isSafeInteger`, `parseFloat`,
`parseInt`

**Prototype methods:** `toExponential`, `toFixed`, `toLocaleString`, `toPrecision`,
`toString`, `valueOf`

### 3.5 Boolean (ES §20.3)

Prototype methods: `toString()`, `valueOf()`

### 3.6 Symbol (ES §20.4)

Static methods: `Symbol.for(key)`, `Symbol.keyFor(symbol)`

Well-known symbols implemented as singletons:
- `Symbol.asyncIterator`, `Symbol.hasInstance`, `Symbol.isConcatSpreadable`,
  `Symbol.iterator`, `Symbol.match`, `Symbol.matchAll`, `Symbol.replace`,
  `Symbol.search`, `Symbol.species`, `Symbol.split`, `Symbol.toPrimitive`,
  `Symbol.toStringTag`, `Symbol.unscopables`, `Symbol.dispose`,
  `Symbol.asyncDispose`, `Symbol.metadata`

### 3.7 Map (ES §24.1)

**Implementation:** `JSMap` wraps .NET's `Dictionary<JSValue, JSValue>` with a
custom `IEqualityComparer<JSValue>` that uses SameValueZero comparison.

Insertion order is maintained using an ordered dictionary or a linked structure.

Methods: `clear`, `delete`, `entries`, `forEach`, `get`, `has`, `keys`, `set`,
`values`, `[@@iterator]`, `.size`

### 3.8 Set (ES §24.2)

**Implementation:** `JSSet` wraps .NET's `HashSet<JSValue>` with SameValueZero.

Methods: `add`, `clear`, `delete`, `difference` (ES2025), `entries`, `forEach`,
`has`, `intersection` (ES2025), `isDisjointFrom` (ES2025),
`isSubsetOf` (ES2025), `isSupersetOf` (ES2025), `keys`, `symmetricDifference` (ES2025),
`union` (ES2025), `values`, `[@@iterator]`, `.size`

### 3.9 WeakMap / WeakSet (ES §24.3, §24.4)

**Implementation:** Use .NET's `ConditionalWeakTable<JSObject, JSValue>` (for WeakMap)
and a similar weak-reference collection (for WeakSet).

### 3.10 Promise (ES §27.2)

**Implementation:** `JSPromise` is backed by .NET `TaskCompletionSource<JSValue>`.

Constructor: `new Promise((resolve, reject) => { ... })`

Static methods: `all`, `allSettled`, `any`, `race`, `reject`, `resolve`,
`try` (ES2025), `withResolvers` (ES2024)

Prototype methods: `catch`, `finally`, `then`

See [09-async-concurrency.md](./09-async-concurrency.md) for full async details.

### 3.11 RegExp (ES §22.2)

**Implementation:** `JSRegExp` wraps .NET `Regex` with ES-specific semantics.
Includes a regex syntax transpiler for ES↔.NET differences.

Key properties: `flags`, `global`, `ignoreCase`, `multiline`, `source`, `sticky`,
`unicode`, `dotAll`, `hasIndices`, `unicodeSets`, `lastIndex`

Methods: `exec`, `test`, `toString`, `[@@match]`, `[@@matchAll]`, `[@@replace]`,
`[@@search]`, `[@@split]`

### 3.12 Date (ES §21.4)

**Implementation:** `JSDate` stores time as a double (milliseconds since epoch),
identical to JS semantics. Uses .NET `DateTimeOffset` for calendar calculations.

Full method set: `getDate`, `getDay`, `getFullYear`, `getHours`, `getMilliseconds`,
`getMinutes`, `getMonth`, `getSeconds`, `getTime`, `getTimezoneOffset`,
`getUTCDate`, `getUTCDay`, `getUTCFullYear`, `getUTCHours`, `getUTCMilliseconds`,
`getUTCMinutes`, `getUTCMonth`, `getUTCSeconds`, `setDate`, `setFullYear`,
`setHours`, `setMilliseconds`, `setMinutes`, `setMonth`, `setSeconds`, `setTime`,
`setUTCDate`, `setUTCFullYear`, `setUTCHours`, `setUTCMilliseconds`,
`setUTCMinutes`, `setUTCMonth`, `setUTCSeconds`, `toDateString`, `toISOString`,
`toJSON`, `toLocaleDateString`, `toLocaleString`, `toLocaleTimeString`,
`toString`, `toTimeString`, `toUTCString`, `valueOf`

Static: `Date.now()`, `Date.parse(str)`, `Date.UTC(...)`

### 3.13 JSON (ES §25.5)

`JSON.parse(text, reviver?)` — Implemented using a custom parser (not .NET's
`System.Text.Json`) to match ES exact parsing rules (e.g., no trailing commas,
no comments, specific number format).

`JSON.stringify(value, replacer?, space?)` — Implements the full ES serialization
algorithm including `toJSON()` method calls, replacer functions/arrays, and space
formatting. Handles circular references by throwing TypeError.

`JSON.isRawJSON(value)` (ES2025), `JSON.rawJSON(string)` (ES2025)

### 3.14 Math (ES §21.3)

All `Math` methods delegate to `System.Math` or custom implementations:

`abs`, `acos`, `acosh`, `asin`, `asinh`, `atan`, `atan2`, `atanh`, `cbrt`,
`ceil`, `clz32`, `cos`, `cosh`, `exp`, `expm1`, `floor`, `fround`, `hypot`,
`imul`, `log`, `log10`, `log1p`, `log2`, `max`, `min`, `pow`, `random`,
`round`, `sign`, `sin`, `sinh`, `sqrt`, `tan`, `tanh`, `trunc`,
`f16round` (ES2025), `sumPrecise` (ES2025)

Constants: `E`, `LN10`, `LN2`, `LOG10E`, `LOG2E`, `PI`, `SQRT1_2`, `SQRT2`

### 3.15 Error Types (ES §20.5)

All error constructors: `Error`, `AggregateError`, `EvalError`, `RangeError`,
`ReferenceError`, `SyntaxError`, `TypeError`, `URIError`, `SuppressedError`

Properties: `message`, `name`, `cause` (ES2022), `stack` (non-standard but expected)

### 3.16 TypedArrays (ES §23.2)

All typed arrays: `Int8Array`, `Uint8Array`, `Uint8ClampedArray`, `Int16Array`,
`Uint16Array`, `Int32Array`, `Uint32Array`, `Float16Array` (ES2025),
`Float32Array`, `Float64Array`, `BigInt64Array`, `BigUint64Array`

**Implementation:** Each typed array wraps a .NET array of the corresponding
primitive type, with an `ArrayBuffer` providing the underlying storage.

### 3.17 ArrayBuffer / SharedArrayBuffer / DataView (ES §25.1, §25.2, §25.3)

`ArrayBuffer` wraps a `byte[]`. `DataView` provides typed access into the buffer.
`SharedArrayBuffer` uses shared memory primitives.

### 3.18 Proxy / Reflect (ES §28.2, §28.3)

Full implementation as described in spec 04 §10.

### 3.19 Atomics (ES §25.4)

Implemented using .NET's `Interlocked` and `Thread` primitives for:
`add`, `and`, `compareExchange`, `exchange`, `isLockFree`, `load`, `or`,
`store`, `sub`, `wait`, `waitAsync`, `notify`, `xor`

### 3.20 Iterator Helpers (TC39 Stage 3 → ES2025)

`Iterator.prototype` methods: `drop`, `every`, `filter`, `find`, `flatMap`,
`forEach`, `map`, `reduce`, `some`, `take`, `toArray`,
`[Symbol.iterator]`, `[Symbol.toStringTag]`

`Iterator.from(obj)` — wraps an iterable into a proper Iterator.

### 3.21 Intl (ECMA-402)

Internationalization API backed by .NET's `System.Globalization` and ICU:
`Intl.Collator`, `Intl.DateTimeFormat`, `Intl.DisplayNames`, `Intl.DurationFormat`,
`Intl.ListFormat`, `Intl.Locale`, `Intl.NumberFormat`, `Intl.PluralRules`,
`Intl.RelativeTimeFormat`, `Intl.Segmenter`

---

## 4. Global Functions (ES §19.2, §19.3)

| Function | Implementation |
|----------|---------------|
| `eval(x)` | Runtime compilation (see spec 04 §15) |
| `isFinite(x)` | `!Double.IsInfinity(x) && !Double.IsNaN(x)` |
| `isNaN(x)` | `Double.IsNaN(ToNumber(x))` |
| `parseFloat(str)` | Custom parser matching ES spec |
| `parseInt(str, radix?)` | Custom parser matching ES spec |
| `decodeURI(str)` | URI decode (full URI) |
| `decodeURIComponent(str)` | URI decode (component) |
| `encodeURI(str)` | URI encode (full URI) |
| `encodeURIComponent(str)` | URI encode (component) |
| `globalThis` | Reference to the global object |
| `undefined` | `JSValue.Undefined` |
| `NaN` | `JSNumber(double.NaN)` |
| `Infinity` | `JSNumber(double.PositiveInfinity)` |
| `structuredClone(value, options?)` | Deep clone via serialization |
| `queueMicrotask(callback)` | Enqueue on microtask queue |
| `atob(data)` / `btoa(data)` | Base64 encode/decode |

---

## 5. Spec Compliance Testing

Each built-in is validated against the TC39 test262 suite. The runtime includes
a test harness adapter that:

1. Maps test262's `$262` object to TsClr runtime introspection APIs.
2. Provides `$DONOTEVALUATE()`, `assert`, `assert.throws`, etc.
3. Tracks pass/fail per test, generates compliance reports.

Target: 95%+ pass rate on non-Annex-B tests for v1.0.
