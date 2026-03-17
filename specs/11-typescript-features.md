# 11 — TypeScript-Specific Features

This document specifies how TypeScript language features (beyond standard ECMAScript)
are compiled to CIL. TypeScript's type system is primarily a compile-time construct
and is erased at runtime, but several TS features have runtime semantics.

---

## 1. Type Erasure

The following TypeScript constructs are **erased** during compilation (no CIL output):

- Type annotations (`x: number`, `function f(a: string): boolean`)
- Interfaces (`interface Foo { ... }`)
- Type aliases (`type Bar = string | number`)
- Generic type parameters (`function f<T>(x: T): T`)
- Type assertions (`x as string`, `<string>x`)
- Non-null assertions (`x!`)
- `declare` statements (`declare function f(): void`)
- Conditional types, mapped types, template literal types
- `satisfies` operator
- `is` type predicates (return type annotation only)
- `infer` keyword
- `keyof`, `typeof` (type-level)
- Index signatures
- Tuple type labels

---

## 2. Enums (TS §8)

### 2.1 Numeric Enums

```typescript
enum Direction {
    Up,        // 0
    Down,      // 1
    Left,      // 2
    Right      // 3
}
```

Compiles to an object literal with bidirectional mapping:

```
// CIL pseudocode:
// Create the enum object
newobj instance void [TsClr.Runtime]JSObject::.ctor()
dup
// Direction.Up = 0
dup; ldstr "Up"; ldc.r8 0; box_to_jsvalue; set
dup; ldc.r8 0; box_to_jsvalue; ldstr "Up"; set   // reverse mapping: Direction[0] = "Up"
// Direction.Down = 1
dup; ldstr "Down"; ldc.r8 1; box_to_jsvalue; set
dup; ldc.r8 1; box_to_jsvalue; ldstr "Down"; set
// ... etc
stsfld class [TsClr.Runtime]JSValue Module::Direction
```

**Static path optimization:** When a numeric enum value is used in a typed context,
the compiler emits the constant directly:

```typescript
const dir: Direction = Direction.Up;
// CIL (static path): ldc.i4.0   (no object lookup needed)
```

### 2.2 String Enums

```typescript
enum Color {
    Red = "RED",
    Green = "GREEN",
    Blue = "BLUE"
}
```

Compiles to an object with string values (no reverse mapping):

```
newobj instance void [TsClr.Runtime]JSObject::.ctor()
dup; ldstr "Red"; ldstr "RED"; new_jsstring; set
dup; ldstr "Green"; ldstr "GREEN"; new_jsstring; set
dup; ldstr "Blue"; ldstr "BLUE"; new_jsstring; set
stsfld class [TsClr.Runtime]JSValue Module::Color
```

### 2.3 `const enum`

```typescript
const enum Flags {
    None = 0,
    Read = 1,
    Write = 2,
    Execute = 4
}

const perms = Flags.Read | Flags.Write;
```

`const enum` values are **inlined** at compile time. No runtime object is created:

```
// const perms = Flags.Read | Flags.Write;
// CIL:
ldc.i4.1     // Flags.Read = 1
ldc.i4.2     // Flags.Write = 2
or           // 1 | 2 = 3
stloc.s perms
```

### 2.4 Enum Merging (Declaration Merging)

TypeScript allows enum declarations to be split across multiple statements:

```typescript
enum Color { Red, Green, Blue }
enum Color { Yellow = 3, Purple, Orange }
```

The compiler merges these into a single runtime object.

---

## 3. Namespaces (TS §14)

### 3.1 Basic Namespaces

```typescript
namespace Geometry {
    export function area(r: number): number {
        return Math.PI * r * r;
    }

    export class Circle {
        constructor(public radius: number) {}
    }
}
```

Compiles to an IIFE-like pattern that produces an object:

```
// CIL pseudo:
// Create namespace object
newobj instance void [TsClr.Runtime]JSObject::.ctor()
// Define area function on it
dup; ldstr "area"; create_function(area_impl); set
// Define Circle constructor on it
dup; ldstr "Circle"; create_function(Circle_constructor); set
stsfld class [TsClr.Runtime]JSValue Module::Geometry
```

### 3.2 Nested Namespaces

```typescript
namespace Outer.Inner {
    export const x = 42;
}
```

Creates nested objects: `Outer.Inner.x`.

### 3.3 Namespace Merging with Classes/Functions

```typescript
class Foo { }
namespace Foo {
    export const bar = 1;
}
// Foo is both a class and has Foo.bar
```

The namespace members are added as static properties on the function/class object.

---

## 4. Decorators (TS 5.0+ / TC39 Stage 3)

### 4.1 Class Decorators

```typescript
function sealed(target: Function, context: ClassDecoratorContext) {
    Object.seal(target);
    Object.seal(target.prototype);
}

@sealed
class BugReport {
    type = "report";
    title: string;
    constructor(t: string) { this.title = t; }
}
```

Lowered to:

```typescript
let BugReport = class BugReport {
    type = "report";
    title: string;
    constructor(t: string) { this.title = t; }
};

BugReport = sealed(BugReport, {
    kind: "class",
    name: "BugReport",
    addInitializer(fn) { /* ... */ }
}) ?? BugReport;
```

### 4.2 Method Decorators

```typescript
function log(target: Function, context: ClassMethodDecoratorContext) {
    return function (this: any, ...args: any[]) {
        console.log(`Calling ${context.name}`, args);
        return target.call(this, ...args);
    };
}

class Calculator {
    @log
    add(a: number, b: number) { return a + b; }
}
```

### 4.3 Accessor Decorators

```typescript
function clamp(min: number, max: number) {
    return function (target: any, context: ClassAccessorDecoratorContext) {
        return {
            set(value: number) {
                value = Math.min(max, Math.max(min, value));
                context.access.set.call(this, value);
            },
            get() {
                return context.access.get.call(this);
            },
            init(value: number) {
                return Math.min(max, Math.max(min, value));
            }
        };
    };
}

class Slider {
    @clamp(0, 100)
    accessor value = 50;
}
```

### 4.4 Field Decorators

```typescript
function defaultValue(value: any) {
    return function (target: undefined, context: ClassFieldDecoratorContext) {
        return function (initialValue: any) {
            return initialValue ?? value;
        };
    };
}

class Config {
    @defaultValue(3000)
    timeout?: number;
}
```

### 4.5 Decorator Metadata (TC39 Stage 3)

```typescript
Symbol.metadata  // provides access to decorator metadata

function meta(key: string, value: any) {
    return function (target: any, context: DecoratorContext) {
        context.metadata[key] = value;
    };
}

@meta("version", 2)
class MyClass {
    @meta("required", true)
    name: string = "";
}

MyClass[Symbol.metadata]; // { version: 2, name: { required: true } }
```

---

## 5. Parameter Properties

```typescript
class Point {
    constructor(public x: number, public y: number, private z: number = 0) {}
}
```

Lowered to:

```typescript
class Point {
    x: number;
    y: number;
    #z: number;
    constructor(x: number, y: number, z: number = 0) {
        this.x = x;
        this.y = y;
        this.#z = z;
    }
}
```

---

## 6. `abstract` Classes and Methods

```typescript
abstract class Shape {
    abstract area(): number;
    describe(): string { return `Area: ${this.area()}`; }
}
```

The `abstract` class compiles to a normal CLR class extending `JSObject`.
`abstract` methods are checked at compile-time only — no runtime enforcement
is needed (TypeScript already prevents instantiation).

However, if the user attempts `new Shape()` via dynamic code, the constructor
should throw a `TypeError`.

---

## 7. Generics

### 7.1 Type Erasure for Generics

Generics are erased at runtime:

```typescript
function identity<T>(x: T): T { return x; }
const a = identity(42);       // T = number
const b = identity("hello");  // T = string
```

Both calls compile to the same CIL method (operating on `JSValue` or the inferred
static type):

```
// Static path (when T is known):
// identity(42) → direct pass-through, no boxing if both sides are int32
// identity("hello") → direct pass-through for string

// Dynamic path (when T is unknown):
// Single method: JSValue identity(JSValue x) { return x; }
```

### 7.2 Generic Constraints

```typescript
function getLength<T extends { length: number }>(x: T): number {
    return x.length;
}
```

The constraint is enforced at compile-time. At runtime, the property access
compiles to `x.Get("length")` (dynamic path) or direct field access (static path
if the shape is known).

### 7.3 Generic Classes

```typescript
class Container<T> {
    constructor(private value: T) {}
    get(): T { return this.value; }
    set(value: T): void { this.value = value; }
}
```

Compiles to a single CLR class (no CLR generic instantiation). The generic type
parameter is erased; all operations use `JSValue` or the static path based on
usage-site type information.

**Future optimization:** For `Container<number>`, the compiler may emit a
specialized version using `double` fields to avoid boxing.

---

## 8. Utility Types (Compile-Time Only)

These types are purely compile-time and produce no runtime code:

`Partial<T>`, `Required<T>`, `Readonly<T>`, `Record<K, V>`, `Pick<T, K>`,
`Omit<T, K>`, `Exclude<T, U>`, `Extract<T, U>`, `NonNullable<T>`,
`Parameters<T>`, `ConstructorParameters<T>`, `ReturnType<T>`,
`InstanceType<T>`, `ThisParameterType<T>`, `OmitThisParameter<T>`,
`ThisType<T>`, `Uppercase<T>`, `Lowercase<T>`, `Capitalize<T>`,
`Uncapitalize<T>`, `Awaited<T>`, `NoInfer<T>`

---

## 9. Assertion Functions and Type Guards

### 9.1 Type Guards

```typescript
function isString(x: unknown): x is string {
    return typeof x === "string";
}
```

The `x is string` return type is compile-time only. At runtime, this is just
a function returning `boolean`.

### 9.2 Assertion Functions

```typescript
function assertDefined<T>(x: T | undefined): asserts x is T {
    if (x === undefined) throw new Error("Value is undefined");
}
```

Same as type guards — the assertion signature is erased. The function body
provides runtime behavior.

---

## 10. `using` Declarations (TS 5.2+ / TC39 Explicit Resource Management)

```typescript
function readConfig(): string {
    using file = openFile("config.json");
    return file.readAll();
}

async function fetchData(): Promise<string> {
    await using connection = await openConnection();
    return connection.query("SELECT *");
}
```

See spec 04 §17 for the lowering.

---

## 11. `satisfies` Operator (TS 4.9+)

```typescript
const palette = {
    red: [255, 0, 0],
    green: "#00ff00",
} satisfies Record<string, string | number[]>;
```

`satisfies` is purely a compile-time check — no runtime code is emitted.
The expression value is the same as without `satisfies`.

---

## 12. Const Type Parameters (TS 5.0+)

```typescript
function asConst<const T>(value: T): T { return value; }
const x = asConst({ a: 1, b: "hello" });
// x has type { readonly a: 1, readonly b: "hello" } — but only at compile time
```

No runtime impact — this is purely a type inference directive.

---

## 13. Module Augmentation and Declaration Merging

```typescript
// Augment an existing module
declare module "express" {
    interface Request {
        user?: User;
    }
}
```

Module augmentation is compile-time only — it extends the type checker's knowledge
but produces no runtime code.

---

## 14. JSX/TSX

### 14.1 JSX Transform

```tsx
const element = <div className="hello">World</div>;
```

With the "react-jsx" transform (TS 4.1+), compiles to:

```typescript
import { jsx } from "react/jsx-runtime";
const element = jsx("div", { className: "hello", children: "World" });
```

The `jsx` function call compiles like any other function call. The import
follows normal module resolution.

### 14.2 JSX Factory

With the classic transform, compiles to:

```typescript
const element = React.createElement("div", { className: "hello" }, "World");
```

The JSX factory is configurable via `tsconfig.json` `"jsxFactory"` option.

---

## 15. `import type` / `export type`

```typescript
import type { Foo } from "./types";
export type { Bar };
```

These are fully erased — no import/export code is generated. The type-checker
uses them, but they produce no CIL output.

---

## 16. `declare` Blocks

```typescript
declare global {
    interface Window {
        myProp: string;
    }
}

declare module "*.css" {
    const styles: Record<string, string>;
    export default styles;
}
```

All `declare` constructs are compile-time only. They inform the type checker
but produce no runtime code.

---

## 17. `override` Keyword (TS 4.3+)

```typescript
class Base {
    greet() { return "hello"; }
}

class Derived extends Base {
    override greet() { return "hi"; }
}
```

`override` is a compile-time check only. The method compiles identically
with or without it.

---

## 18. `accessor` Keyword (TS 4.9+ with Decorators)

```typescript
class Foo {
    accessor name: string = "";
}
```

Auto-accessor lowers to a private backing field + getter/setter pair:

```typescript
class Foo {
    #name_accessor_storage: string = "";
    get name(): string { return this.#name_accessor_storage; }
    set name(value: string) { this.#name_accessor_storage = value; }
}
```

---

## 19. Import Attributes (TS 5.3+)

```typescript
import data from "./data.json" with { type: "json" };
import styles from "./styles.css" with { type: "css" };
```

The `with` clause informs the module loader how to interpret the module.
For TsClr:

| `type` value | Behavior |
|-------------|----------|
| `"json"` | Parse as JSON, export default the parsed value |
| `"css"` | If a CSS binding provider is registered, use it; otherwise error |
| Custom | Delegate to binding providers |

---

## 20. Enum Const Assertions (TS 5.0+)

```typescript
enum E { A = 1, B = 2 }
const x = E.A as const;
// x has literal type E.A (value 1) — compile time only
```

---

## 21. TypeScript 5.x – 7.0 Feature Summary

| Version | Feature | Runtime Impact | Spec Reference |
|---------|---------|---------------|----------------|
| 5.0 | Decorators (TC39) | Yes — function call lowering | §4 above |
| 5.0 | `const` type parameters | No | §12 |
| 5.0 | Enum improvements | Yes — const enum inlining | §2 |
| 5.1 | `@param` JSDoc link resolution | No | — |
| 5.2 | `using` / `await using` | Yes — try/finally lowering | Spec 04 §17 |
| 5.2 | Decorator metadata | Yes — Symbol.metadata | §4.5 |
| 5.3 | Import attributes (`with`) | Yes — module loader | §19 |
| 5.4 | `NoInfer<T>` utility type | No | — |
| 5.5 | Inferred type predicates | No | — |
| 5.5 | Regular expression syntax checking | No (compile-time) | — |
| 5.6 | Iterator helper methods | Yes — built-in (spec 08) | — |
| 5.6 | `--noUncheckedSideEffectImports` | Compile-time | — |
| 5.7 | `--erasableSyntaxOnly` mode | Config only | — |
| 6.0 | Improved `--isolatedDeclarations` | Compile-time | — |
| 5.9 | `import defer` (deferred module evaluation) | Yes — lazy module init | §22 |
| 6.0 | Temporal API types (TC39 Stage 4) | Yes — built-in types | §23 |
| 6.0 | Strict-by-default, ES2025 target default | Config only | — |
| 6.0 | Subpath imports (`#/`) | Yes — module resolution | Spec 06 |
| 6.0 | Map `getOrInsert`/`getOrInsertComputed` types | Yes — built-in types | — |
| 6.0 | Deprecation of `--target es5`, legacy module modes | Config only | — |
| 7.0 | Go-based compiler rewrite (Corsa/tsgo) | N/A — TsClr uses TS API | — |
| 7.0 | Removal of deprecated features (legacy modules, ES5) | Config only | — |

---

## 22. `import defer` (TS 5.9+ / TC39 Deferred Module Evaluation)

```typescript
import defer * as utils from "./heavy-utils";

// Module "./heavy-utils" is NOT evaluated at import time.
// It is evaluated lazily when any export is first accessed:
utils.compute(42);   // ← evaluation happens here
```

### 22.1 Compilation

Deferred imports change the module initialization order. Instead of calling
`$Initialize()` eagerly during the entry module's initialization, the deferred
module's init is wrapped in a lazy initializer:

```
// Deferred module class gets a lazy $Initialize:
.field private static bool $initialized
.field private static object $initLock

.method public hidebysig static void '$EnsureInitialized'() cil managed
{
    ldsfld bool 'Module$heavy_utils'::$initialized
    brtrue DONE

    // Thread-safe lazy init (double-checked locking)
    ldsfld object 'Module$heavy_utils'::$initLock
    call void [System.Runtime]System.Threading.Monitor::Enter(object)
    .try
    {
        ldsfld bool 'Module$heavy_utils'::$initialized
        brtrue RELEASE
        call void 'Module$heavy_utils'::$Initialize()
        ldc.i4.1
        stsfld bool 'Module$heavy_utils'::$initialized
        RELEASE:
        leave DONE
    }
    finally
    {
        ldsfld object 'Module$heavy_utils'::$initLock
        call void [System.Runtime]System.Threading.Monitor::Exit(object)
        endfinally
    }
    DONE:
    ret
}
```

Each export getter for a deferred module calls `$EnsureInitialized()` before
returning the export value.

---

## 23. Temporal API (TC39 Stage 4, TS 6.0+)

The Temporal API provides immutable date/time types with timezone and calendar
support. TsClr implements these as built-in objects in the runtime:

```typescript
import { Temporal } from "temporal";

const now = Temporal.Now.zonedDateTimeISO();
const date = Temporal.PlainDate.from("2026-03-17");
const duration = Temporal.Duration.from({ hours: 2, minutes: 30 });
const later = now.add(duration);
```

### 23.1 CLR Implementation

Temporal types map to runtime classes backed by .NET's `DateTimeOffset`,
`TimeZoneInfo`, and `System.Globalization.Calendar`:

| Temporal Type | Backing .NET Type | Notes |
|--------------|-------------------|-------|
| `Temporal.Instant` | `DateTimeOffset` (UTC) | Nanosecond precision via extra field |
| `Temporal.ZonedDateTime` | `DateTimeOffset` + `TimeZoneInfo` + calendar ID | |
| `Temporal.PlainDate` | `DateOnly` + calendar | |
| `Temporal.PlainTime` | `TimeOnly` | Nanosecond precision via extra field |
| `Temporal.PlainDateTime` | `DateTime` + calendar | |
| `Temporal.PlainYearMonth` | Custom | |
| `Temporal.PlainMonthDay` | Custom | |
| `Temporal.Duration` | Custom (separate fields for each unit) | No .NET equivalent |
| `Temporal.Calendar` | `System.Globalization.Calendar` | ISO 8601 default |
| `Temporal.TimeZone` | `TimeZoneInfo` | IANA names |

### 23.2 Key Differences from Date

- All Temporal objects are **immutable** (methods return new instances).
- Arithmetic is explicit: `.add()`, `.subtract()`, `.until()`, `.since()`.
- Timezone-aware operations avoid the pitfalls of `Date`.
- Calendar-aware for non-Gregorian calendars.

---

## 24. Additional TC39 Proposals (Stage 3/4, 2024-2026)

### 24.1 Set Methods (ES2025, TS 5.5+)

```typescript
const a = new Set([1, 2, 3]);
const b = new Set([2, 3, 4]);
a.union(b);              // Set {1, 2, 3, 4}
a.intersection(b);       // Set {2, 3}
a.difference(b);         // Set {1}
a.symmetricDifference(b); // Set {1, 4}
a.isSubsetOf(b);         // false
```

Runtime: Implemented on `JSSet` in TsClr.Runtime (see spec 08).

### 24.2 Iterator Helpers (ES2025, TS 5.6+)

```typescript
const evens = [1, 2, 3, 4, 5].values()
    .filter(n => n % 2 === 0)
    .map(n => n * 10)
    .toArray();
// [20, 40]
```

Runtime: Methods on `Iterator.prototype` in TsClr.Runtime (see spec 08).

### 24.3 `Promise.try` (ES2025)

```typescript
const result = await Promise.try(() => {
    if (Math.random() > 0.5) throw new Error("bad luck");
    return 42;
});
```

Wraps a synchronous function in a Promise, catching synchronous exceptions.

### 24.4 Float16Array and Math.f16round (ES2025)

New typed array type and math helper for 16-bit floats.

### 24.5 `RegExp.escape` (ES2025)

```typescript
const pattern = RegExp.escape("hello (world)");
// "hello\\ \\(world\\)"
```

### 24.6 `Error.isError` (ES2026)

```typescript
Error.isError(new TypeError("x"));  // true
Error.isError({ message: "x" });    // false
```

### 24.7 `Math.sumPrecise` (ES2026)

```typescript
Math.sumPrecise([0.1, 0.2, 0.3]);  // 0.6 (compensated summation)
```

### 24.8 `Uint8Array` Base64/Hex (ES2026)

```typescript
const bytes = Uint8Array.fromBase64("SGVsbG8=");
const hex = bytes.toHex();          // "48656c6c6f"
const b64 = bytes.toBase64();       // "SGVsbG8="
```
