# 07 — CLR Interop

---

## 1. Overview

TsClr provides seamless interoperability between TypeScript code and .NET libraries.
TypeScript code can import and use .NET types, and .NET code (C#, F#) can consume
TsClr-compiled assemblies.

---

## 2. The `clr:` Import Specifier

### 2.1 Syntax

```typescript
// Import a namespace (all public types become available)
import { DateTime, TimeSpan } from "clr:System";
import { JsonSerializer } from "clr:System.Text.Json";
import { HttpClient } from "clr:System.Net.Http";

// Import with alias
import { List as DotNetList } from "clr:System.Collections.Generic";

// Namespace import
import * as IO from "clr:System.IO";

// Import a specific type with its full namespace
import { Regex } from "clr:System.Text.RegularExpressions";
```

### 2.2 Resolution

The `clr:` specifier is resolved as follows:

```
clr:System.Text.Json
  │
  ├── 1. Parse namespace: "System.Text.Json"
  │
  ├── 2. Find the assembly containing this namespace:
  │      a. Check tsclr.config.json "clrReferences" list
  │      b. Check the target framework's reference assemblies
  │      c. Check NuGet packages referenced in the project
  │      d. Check the runtime's shared framework assemblies
  │
  ├── 3. Load type metadata from the assembly
  │      (using System.Reflection.MetadataLoadContext or
  │       direct metadata table parsing)
  │
  └── 4. Generate TypeScript type declarations for the imported types
         (for the compiler's type-checker to use)
```

### 2.3 Type Declaration Generation

When the compiler encounters a `clr:` import, it generates synthetic TypeScript
declarations that the TS type-checker can understand:

```typescript
// For clr:System, the compiler generates (in memory):
declare module "clr:System" {
    class DateTime {
        static readonly Now: DateTime;
        static readonly UtcNow: DateTime;
        static readonly MinValue: DateTime;
        static readonly MaxValue: DateTime;

        constructor(year: number, month: number, day: number);
        constructor(year: number, month: number, day: number,
                    hour: number, minute: number, second: number);

        readonly Year: number;
        readonly Month: number;
        readonly Day: number;
        readonly Hour: number;
        readonly Minute: number;
        readonly Second: number;

        AddDays(days: number): DateTime;
        AddHours(hours: number): DateTime;
        ToString(format?: string): string;
        // ... all public instance and static members
    }

    class TimeSpan {
        constructor(hours: number, minutes: number, seconds: number);
        static FromMilliseconds(ms: number): TimeSpan;
        readonly TotalMilliseconds: number;
        readonly TotalSeconds: number;
        // ...
    }

    // ... all public types in System namespace
}
```

---

## 3. Type Marshaling

### 3.1 JS → CLR (Calling .NET Methods)

When TypeScript code calls a CLR method, arguments are marshaled from JSValue
(or static TS types) to CLR types:

| TypeScript Value | Target CLR Type | Marshaling |
|-----------------|----------------|------------|
| `number` | `int`, `long`, `float`, `double`, `decimal` | Numeric conversion (with range check for int types) |
| `string` | `string` | Direct (both are UTF-16) |
| `boolean` | `bool` | Direct |
| `null` | Any nullable reference/value type | CLR `null` or `Nullable<T>.HasValue = false` |
| `undefined` | Any nullable type | CLR `null` (or error if non-nullable) |
| `bigint` | `BigInteger` | Direct |
| `number[]` | `int[]`, `double[]`, etc. | Element-wise conversion |
| `string[]` | `string[]` | Direct |
| `object { ... }` | CLR class/struct | Property-by-property marshaling (if decorated) |
| `Map<K, V>` | `Dictionary<K, V>` | Iterative copy |
| `Set<T>` | `HashSet<T>` | Iterative copy |
| Arrow/function | `Action<>`, `Func<>`, `delegate` | Wrap in CLR delegate |
| `Promise<T>` | `Task<T>` | Bridge via TaskCompletionSource |
| JSObject wrapping CLR type | The wrapped CLR type | Unwrap directly |
| `Uint8Array` | `byte[]` | Direct buffer copy or shared memory |
| `ArrayBuffer` | `byte[]` | Direct buffer copy |

### 3.2 CLR → JS (Return Values)

When a CLR method returns a value to TypeScript:

| CLR Type | TypeScript Value | Marshaling |
|----------|-----------------|------------|
| `int`, `long`, `float`, `double` | `number` | Convert to `double` (JS number) |
| `decimal` | `number` | Convert to `double` (may lose precision) |
| `string` | `string` | Direct |
| `bool` | `boolean` | Direct |
| `void` | `undefined` | |
| `null` | `null` | |
| `DateTime` | Projected `DateTime` object | Wrap in JSClrProxy |
| `Task<T>` | `Promise<T>` | Bridge via TaskCompletionSource |
| `IEnumerable<T>` | Iterable object | Wrap with `[Symbol.iterator]` |
| `IAsyncEnumerable<T>` | AsyncIterable object | Wrap with `[Symbol.asyncIterator]` |
| `Nullable<T>` | `T \| null` | Unwrap; null if no value |
| Any class/struct | Projected object | Wrap in JSClrProxy |
| Enums | `number` (numeric enum) | Cast to int |
| Tuples `(T1, T2)` | `[T1, T2]` (JS array) | Element-wise marshal |
| `byte[]` | `Uint8Array` | Buffer copy or shared memory |
| Events | N/A (subscribe via `on`/`off` pattern) | See §6 |

### 3.3 JSClrProxy — Wrapping CLR Objects

CLR objects returned to JS are wrapped in a `JSClrProxy`:

```csharp
public class JSClrProxy : JSObject
{
    internal object ClrObject { get; }
    internal Type ClrType { get; }
    private readonly ClrTypeProjection projection;

    public JSClrProxy(object clrObject, ClrTypeProjection projection)
    {
        this.ClrObject = clrObject;
        this.ClrType = clrObject.GetType();
        this.projection = projection;
    }

    public override JSValue Get(JSValue key)
    {
        var name = key.ToStringJS();

        // Check for projected member
        var member = projection.GetMember(name);
        if (member != null)
            return member.GetValue(this);

        // Fall back to JSObject property lookup (for any JS-side additions)
        return base.Get(key);
    }

    public override bool Set(JSValue key, JSValue value)
    {
        var name = key.ToStringJS();
        var member = projection.GetMember(name);
        if (member is ClrPropertyProjection prop && prop.CanWrite)
        {
            prop.SetValue(this, value);
            return true;
        }
        return base.Set(key, value);
    }
}
```

---

## 4. CIL Emission for CLR Calls

### 4.1 Static Method Call

```typescript
import { Math as DotNetMath } from "clr:System";
const result = DotNetMath.Max(10, 20);
```

```
// Direct CIL — no JSValue wrapping needed on the static path:
ldc.r8 10.0
ldc.r8 20.0
call float64 [System.Runtime]System.Math::Max(float64, float64)
// If result enters dynamic path, wrap in JSNumber
```

### 4.2 Instance Method Call

```typescript
import { StringBuilder } from "clr:System.Text";
const sb = new StringBuilder();
sb.Append("Hello");
sb.Append(" World");
const result = sb.ToString();
```

```
// new StringBuilder()
newobj instance void [System.Runtime]System.Text.StringBuilder::.ctor()
stloc.s sb

// sb.Append("Hello")
ldloc.s sb
ldstr "Hello"
callvirt instance class [System.Runtime]System.Text.StringBuilder
    [System.Runtime]System.Text.StringBuilder::Append(string)
pop    // discard fluent return

// sb.Append(" World")
ldloc.s sb
ldstr " World"
callvirt instance class [System.Runtime]System.Text.StringBuilder
    [System.Runtime]System.Text.StringBuilder::Append(string)
pop

// sb.ToString()
ldloc.s sb
callvirt instance string [System.Runtime]System.Object::ToString()
stloc.s result
```

### 4.3 Generics

```typescript
import { List } from "clr:System.Collections.Generic";
const list = new List<string>();
list.Add("hello");
```

```
// Instantiate generic type:
newobj instance void class [System.Runtime]System.Collections.Generic.List`1<string>::.ctor()
stloc.s list

ldloc.s list
ldstr "hello"
callvirt instance void class [System.Runtime]System.Collections.Generic.List`1<string>::Add(!0)
```

### 4.4 Properties

```typescript
import { DateTime } from "clr:System";
const now = DateTime.Now;
const year = now.Year;
```

```
// DateTime.Now (static property)
call valuetype [System.Runtime]System.DateTime
    [System.Runtime]System.DateTime::get_Now()
stloc.s now

// now.Year (instance property)
ldloca.s now    // load address for value type
call instance int32 [System.Runtime]System.DateTime::get_Year()
stloc.s year
```

### 4.5 Events

```typescript
import { FileSystemWatcher } from "clr:System.IO";
const watcher = new FileSystemWatcher("/tmp");

watcher.on("Changed", (sender, args) => {
    console.log(`File changed: ${args.FullPath}`);
});
// or equivalently:
watcher.Changed += (sender, args) => { ... };
```

The compiler recognizes CLR event patterns and provides two APIs:

1. **JS-style:** `.on("EventName", handler)` / `.off("EventName", handler)`
2. **C#-style:** `+=` / `-=` operators (desugared to `add_EventName` / `remove_EventName`)

```
// Compile-time: recognize `Changed` as a CLR event
// Emit: create delegate, call add_Changed
ldloc.s watcher
ldloc.s handlerFunction
// Convert JSFunction to FileSystemEventHandler delegate
call class [System.Runtime]System.IO.FileSystemEventHandler
    [TsClr.Runtime]ClrDelegateFactory::Create<FileSystemEventHandler>(JSFunction)
callvirt instance void [System.Runtime]System.IO.FileSystemWatcher::add_Changed(
    class [System.Runtime]System.IO.FileSystemEventHandler)
```

---

## 5. Method Overload Resolution

.NET methods can be overloaded. The compiler resolves overloads using:

1. **TypeScript types** (compile-time): If the argument types are known statically,
   the compiler picks the best overload at compile time.
2. **Runtime resolution**: If argument types are `any`/`unknown`, emit a call to
   `ClrMethodInvoker.ResolveOverload(methodGroup, args)` which uses .NET reflection
   to pick the best match at runtime.

```typescript
import { Console } from "clr:System";
Console.WriteLine(42);          // → overload: WriteLine(int)
Console.WriteLine("hello");    // → overload: WriteLine(string)
Console.WriteLine(true);       // → overload: WriteLine(bool)

const val: any = getVal();
Console.WriteLine(val);         // → runtime overload resolution
```

### 5.1 Overload Scoring

When resolving at compile time:

```
For each candidate overload:
  1. Check parameter count matches (accounting for optional/params)
  2. Score each argument-to-parameter match:
     - Exact type match: 3 points
     - Implicit conversion (e.g., int → double): 2 points
     - JSValue → any CLR type: 1 point
     - No conversion possible: -∞ (disqualify)
  3. Pick highest score; tie → error (ambiguous)
```

---

## 6. Consuming TsClr Assemblies from C#/F#

TsClr-compiled assemblies are standard .NET assemblies that can be referenced from
C# or F#. The public API surface is determined by the module's exports.

### 6.1 Generated Public API

```typescript
// math.ts
export function add(a: number, b: number): number { return a + b; }
export class Calculator {
    result: number = 0;
    add(n: number): Calculator { this.result += n; return this; }
}
```

The compiled assembly exposes:

```csharp
// C# consumer:
using TsClr.Modules;

// Top-level functions are on a static class
var sum = MathModule.Add(1.0, 2.0);  // returns double

// Classes are full CLR classes
var calc = new Calculator();
calc.Add(5.0);
var result = calc.Result;  // double
```

### 6.2 API Projection Rules

| TypeScript Export | CLR API Surface |
|------------------|----------------|
| `export function foo(...)` | `public static JSValue Foo(...)` on module class |
| `export class Bar` | `public class Bar : JSObject` |
| `export const X` | `public static JSValue X { get; }` |
| `export default` | `public static JSValue Default { get; }` |
| `export type` | No CLR emission (types are erased) |
| `export interface` | No CLR emission (types are erased) |
| `export enum` | `public static class` with const fields |

**Naming:** TypeScript `camelCase` exports are projected as `PascalCase` for .NET
convention. The original name is preserved via `[JSExportName("camelCase")]` attribute.

### 6.3 Typed Wrappers

For exported functions with known TS types, the compiler generates both a
JSValue-based signature and a typed convenience overload:

```csharp
// Auto-generated typed wrapper:
public static class MathModule
{
    // JSValue signature (full JS semantics):
    [JSExportName("add")]
    public static JSValue Add(JSValue thisArg, JSValue a, JSValue b) { ... }

    // Typed convenience wrapper (for C# consumers):
    public static double Add(double a, double b) { ... }
}
```

---

## 7. Async Interop

### 7.1 Calling Async CLR Methods from TS

```typescript
import { File } from "clr:System.IO";
const content = await File.ReadAllTextAsync("file.txt");
// Task<string> is automatically projected as Promise<string>
```

CIL: The compiler calls the async CLR method, wraps the returned `Task<T>` in
a `JSPromise`, and the `await` machinery handles the rest.

### 7.2 Calling TS Async Functions from C#

```csharp
// C# calling a TsClr async function:
Task<JSValue> result = myModule.FetchDataAsync();
var value = await result;
```

TS `async function` compiles to a method returning `Task<JSValue>`.

---

## 8. Struct and Value Type Handling

.NET value types (structs) require special handling since they have value semantics:

```typescript
import { DateTime } from "clr:System";
let dt = DateTime.Now;
let dt2 = dt;   // In .NET this is a copy; in JS objects are references

// TsClr wraps structs in JSClrProxy (reference type wrapper)
// Mutation through one reference does NOT affect copies
// This matches the CLR semantics, which the user opted into by using clr:
```

For performance-critical code, the compiler may keep structs as value types on
the static path using `ldloca` / `stloc` patterns.

---

## 9. NuGet Package References

CLR assembly references can come from NuGet packages:

```jsonc
// tsclr.config.json
{
  "clrReferences": [
    "System.Text.Json",
    "Newtonsoft.Json:13.0.3",          // specific version
    "Microsoft.Extensions.Logging"
  ]
}
```

The compiler resolves these via the .NET SDK's NuGet infrastructure. The generated
`.ilproj` or `.csproj` includes `<PackageReference>` items for each.

---

## 10. Unsafe / Advanced Interop

### 10.1 `clr:unsafe` — Direct IL Emission

For advanced scenarios, TsClr supports inline IL via a special API:

```typescript
import { il } from "clr:unsafe";

function unsafeAdd(a: number, b: number): number {
    return il<number>`
        ldarg.0
        ldarg.1
        add
    `;
}
```

This is a compile-time construct — the template literal contents are emitted
as raw CIL. This is inherently unsafe and requires the `"allowUnsafe": true`
config flag.

### 10.2 Pinvoke / Native Interop

For calling native libraries:

```typescript
import { DllImport } from "clr:System.Runtime.InteropServices";

@DllImport("libc")
declare function puts(s: string): number;

puts("Hello from native code!");
```

The compiler emits a P/Invoke method declaration:

```
.method public hidebysig static pinvokeimpl("libc" cdecl)
    int32 puts(string s) cil managed preservesig
{
}
```
