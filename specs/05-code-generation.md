# 05 — Code Generation (CIL Emission)

This document specifies how TsClr-IR nodes translate to CIL instructions. The
primary emission target is `.il` text (for ilasm), with a future path to direct
PE binary emission.

---

## 1. Emission Architecture

```
TsClr-IR Module
    │
    ├── Module class (static class per source file)
    │   ├── Module-level variables → static fields
    │   ├── Module-level functions → static methods
    │   ├── Module initialization → static method $Initialize()
    │   └── Exports → public static getter methods
    │
    ├── Classes → CLR classes extending JSObject
    │   ├── Instance methods → instance methods
    │   ├── Static methods → static methods
    │   ├── Constructor → .ctor
    │   ├── Private fields → private fields
    │   └── Prototype setup → static initializer code
    │
    ├── Closures → nested private classes (Env$N)
    │
    └── State machines → nested classes (for generators/async)
```

### 1.1 Naming Conventions

| Source Construct | CIL Name Pattern | Example |
|-----------------|-------------------|---------|
| Module `src/utils.ts` | `TsClr.Modules.'src/utils'` | Static class |
| Top-level function `greet` | `TsClr.Modules.'src/utils'::greet` | Static method |
| Class `MyClass` | `TsClr.UserTypes.MyClass` | Class |
| Closure env, depth N | `'Env$functionName$N'` | Nested class |
| Lambda (anonymous) | `'Lambda$N'` | Static method |
| Generator state machine | `'SM$functionName'` | Nested class |
| Async state machine | `'ASM$functionName'` | Nested class |
| Computed temp | `'$temp$N'` | Local variable |

---

## 2. CIL Emission Patterns

### 2.1 Literals

```typescript
// String literal
"hello"
// CIL:
ldstr "hello"
// If dynamic path: wrap in JSString
newobj instance void [TsClr.Runtime]JSString::.ctor(string)

// Number literal (integer)
42
// CIL (static path):
ldc.i4.s 42
// CIL (dynamic path):
ldc.r8 42.0
newobj instance void [TsClr.Runtime]JSNumber::.ctor(float64)

// Number literal (float)
3.14
// CIL (static path):
ldc.r8 3.14
// CIL (dynamic path):
ldc.r8 3.14
newobj instance void [TsClr.Runtime]JSNumber::.ctor(float64)

// Boolean
true
// CIL (static path):
ldc.i4.1
// CIL (dynamic path):
ldsfld class [TsClr.Runtime]JSValue [TsClr.Runtime]JSValue::True

// null
null
// CIL:
ldsfld class [TsClr.Runtime]JSValue [TsClr.Runtime]JSValue::Null

// undefined
undefined
// CIL:
ldsfld class [TsClr.Runtime]JSValue [TsClr.Runtime]JSValue::Undefined

// BigInt
123n
// CIL:
ldstr "123"
call class [System.Runtime]System.Numerics.BigInteger
    [System.Runtime]System.Numerics.BigInteger::Parse(string)
newobj instance void [TsClr.Runtime]JSBigInt::.ctor(valuetype System.Numerics.BigInteger)

// RegExp
/pattern/flags
// CIL:
ldstr "pattern"
ldstr "flags"
newobj instance void [TsClr.Runtime]JSRegExp::.ctor(string, string)
```

### 2.2 Variable Access

```typescript
// Local variable (static path)
x
// CIL:
ldloc.s x

// Local variable (dynamic path — JSValue)
x
// CIL:
ldloc.s x    // already a JSValue reference

// Closure variable
x   // where x is captured from outer scope
// CIL:
ldloc.s env          // load closure environment
ldfld float64 Env$outer::x    // load field from env

// Global variable
globalVar
// CIL:
call class [TsClr.Runtime]Realm [TsClr.Runtime]ExecutionContext::get_CurrentRealm()
callvirt instance class [TsClr.Runtime]JSValue
    [TsClr.Runtime]GlobalObject::Get(class [TsClr.Runtime]JSValue)
```

### 2.3 Binary Operations

#### Arithmetic (static path — both operands are `number`)

```typescript
a + b    // where both are number
// CIL:
ldloc.s a
ldloc.s b
add

a - b
// CIL:
ldloc.s a
ldloc.s b
sub

a * b
// CIL:
ldloc.s a
ldloc.s b
mul

a / b
// CIL:
ldloc.s a
ldloc.s b
div

a % b
// CIL:
ldloc.s a
ldloc.s b
rem

a ** b   // exponentiation
// CIL:
ldloc.s a
ldloc.s b
call float64 [System.Runtime]System.Math::Pow(float64, float64)
```

#### Arithmetic (dynamic path — JSValue)

```typescript
a + b    // where types are unknown
// CIL:
ldloc.s a
ldloc.s b
call class [TsClr.Runtime]JSValue
    [TsClr.Runtime]JSRuntime::Add(
        class [TsClr.Runtime]JSValue,
        class [TsClr.Runtime]JSValue)
// JSRuntime.Add implements the full ES addition algorithm:
// 1. ToPrimitive both operands
// 2. If either is string → concatenate
// 3. Otherwise → ToNumber both, add
```

#### Bitwise (always int32)

```typescript
a & b     // ldloc a; ldloc b; and
a | b     // ldloc a; ldloc b; or
a ^ b     // ldloc a; ldloc b; xor
a << b    // ldloc a; ldloc b; shl
a >> b    // ldloc a; ldloc b; shr     (signed)
a >>> b   // ldloc a; ldloc b; shr.un  (unsigned)
~a        // ldloc a; not
```

On dynamic path: `call JSRuntime.ToInt32(a)` first, then bitwise, then box result.

#### Comparison

```typescript
// Static path (number):
a < b     // clt
a > b     // cgt
a <= b    // cgt → ldc.i4.0 → ceq  (not greater than)
a >= b    // clt → ldc.i4.0 → ceq  (not less than)

// Dynamic path:
a < b
// CIL:
ldloc.s a
ldloc.s b
call class [TsClr.Runtime]JSValue
    [TsClr.Runtime]JSRuntime::LessThan(JSValue, JSValue)
// Implements ES Abstract Relational Comparison (§7.2.14)
```

#### Equality

```typescript
// Strict equality (static path, same type):
a === b
// CIL:
ldloc.s a
ldloc.s b
ceq

// Strict equality (dynamic path):
a === b
// CIL:
ldloc.s a
ldloc.s b
call bool [TsClr.Runtime]JSRuntime::StrictEquals(JSValue, JSValue)

// Abstract equality (always dynamic — has coercion rules):
a == b
// CIL:
ldloc.s a
ldloc.s b
call bool [TsClr.Runtime]JSRuntime::AbstractEquals(JSValue, JSValue)
```

### 2.4 Property Access

```typescript
// Static property access (known object shape):
obj.name
// CIL:
ldloc.s obj
ldstr "name"
callvirt instance class [TsClr.Runtime]JSValue
    [TsClr.Runtime]JSValue::Get(class [TsClr.Runtime]JSValue)

// Computed property access:
obj[expr]
// CIL:
ldloc.s obj
/* emit expr */
call class [TsClr.Runtime]JSValue
    [TsClr.Runtime]JSRuntime::ToPropertyKey(class [TsClr.Runtime]JSValue)
callvirt instance class [TsClr.Runtime]JSValue
    [TsClr.Runtime]JSValue::Get(class [TsClr.Runtime]JSValue)

// Property assignment:
obj.name = value
// CIL:
ldloc.s obj
ldstr "name"
/* emit value */
callvirt instance bool [TsClr.Runtime]JSValue::Set(
    class [TsClr.Runtime]JSValue,
    class [TsClr.Runtime]JSValue)
pop    // discard boolean result

// CLR interop property access (static path):
import { DateTime } from "clr:System";
DateTime.Now
// CIL:
call valuetype [System.Runtime]System.DateTime
    [System.Runtime]System.DateTime::get_Now()
```

### 2.5 Function Calls

```typescript
// Direct call (known function):
greet("world")
// CIL:
ldsfld class [TsClr.Runtime]JSValue [TsClr.Runtime]JSValue::Undefined  // this = undefined
ldstr "world"
newobj instance void [TsClr.Runtime]JSString::.ctor(string)
call class [TsClr.Runtime]JSValue 'Module$index'::greet(
    class [TsClr.Runtime]JSValue,    // this
    class [TsClr.Runtime]JSValue     // arg0
)

// Method call:
obj.method(arg1, arg2)
// CIL:
ldloc.s obj                          // this = obj
ldloc.s obj
ldstr "method"
callvirt instance class [TsClr.Runtime]JSValue
    [TsClr.Runtime]JSValue::Get(class [TsClr.Runtime]JSValue)
// stack: [obj, methodFunc]
ldloc.s arg1
ldloc.s arg2
// Construct args array
// Call via JSFunction.Call(thisArg, args[])
callvirt instance class [TsClr.Runtime]JSValue
    [TsClr.Runtime]JSValue::Call(
        class [TsClr.Runtime]JSValue,
        class [TsClr.Runtime]JSValue[])

// new expression:
new Foo(arg1)
// CIL:
ldloc.s FooConstructor
ldloc.s arg1
// Construct args array
ldloc.s FooConstructor   // newTarget = constructor itself
callvirt instance class [TsClr.Runtime]JSValue
    [TsClr.Runtime]JSValue::Construct(
        class [TsClr.Runtime]JSValue[],
        class [TsClr.Runtime]JSValue)
```

### 2.6 Object and Array Literals

```typescript
// Object literal:
const obj = { x: 1, y: "hello", z: fn };
// CIL:
newobj instance void [TsClr.Runtime]JSObject::.ctor()
dup
ldstr "x"
ldc.r8 1.0
newobj instance void [TsClr.Runtime]JSNumber::.ctor(float64)
callvirt instance bool [TsClr.Runtime]JSObject::Set(JSValue, JSValue)
pop
dup
ldstr "y"
ldstr "hello"
newobj instance void [TsClr.Runtime]JSString::.ctor(string)
callvirt instance bool [TsClr.Runtime]JSObject::Set(JSValue, JSValue)
pop
dup
ldstr "z"
ldloc.s fn
callvirt instance bool [TsClr.Runtime]JSObject::Set(JSValue, JSValue)
pop
stloc.s obj

// Array literal:
const arr = [1, 2, 3];
// CIL:
ldc.i4.3
newobj instance void [TsClr.Runtime]JSArray::.ctor(int32)  // capacity hint
dup
ldc.i4.0
ldc.r8 1.0
newobj instance void [TsClr.Runtime]JSNumber::.ctor(float64)
callvirt instance void [TsClr.Runtime]JSArray::SetIndex(int32, JSValue)
// ... repeat for indices 1, 2 ...
stloc.s arr
```

### 2.7 Control Flow

```typescript
// if/else:
if (condition) { thenBody } else { elseBody }
// CIL:
/* emit condition */
brfalse ELSE_LABEL
/* emit thenBody */
br END_LABEL
ELSE_LABEL:
/* emit elseBody */
END_LABEL:

// while:
while (condition) { body }
// CIL:
br CONDITION
LOOP_START:
/* emit body */
CONDITION:
/* emit condition */
brtrue LOOP_START

// do..while:
do { body } while (condition);
// CIL:
LOOP_START:
/* emit body */
/* emit condition */
brtrue LOOP_START

// for:
for (init; condition; update) { body }
// CIL:
/* emit init */
br CONDITION
LOOP_START:
/* emit body */
/* emit update */
CONDITION:
/* emit condition */
brtrue LOOP_START

// switch:
switch (expr) {
    case val1: body1; break;
    case val2: body2; break;
    default: defaultBody;
}
// CIL: chain of comparison + branch instructions
// (or jump table for contiguous integer cases)

// try/catch/finally:
// Direct mapping to .try / catch / finally CIL blocks
// See spec 03 §7 for details.
```

### 2.8 Logical Operators (Short-Circuit)

```typescript
// a && b — short-circuit
// CIL:
/* emit a */
dup
call bool [TsClr.Runtime]JSRuntime::ToBoolean(JSValue)
brfalse SHORT_CIRCUIT    // if falsy, result is a
pop                       // discard a
/* emit b */              // result is b
SHORT_CIRCUIT:

// a || b — short-circuit
// CIL:
/* emit a */
dup
call bool [TsClr.Runtime]JSRuntime::ToBoolean(JSValue)
brtrue SHORT_CIRCUIT     // if truthy, result is a
pop                       // discard a
/* emit b */              // result is b
SHORT_CIRCUIT:

// a ?? b — nullish coalescing
// CIL:
/* emit a */
dup
call bool [TsClr.Runtime]JSRuntime::IsNullOrUndefined(JSValue)
brfalse SHORT_CIRCUIT    // if not null/undefined, result is a
pop                       // discard a
/* emit b */              // result is b
SHORT_CIRCUIT:
```

### 2.9 Assignment Operators

```typescript
// Simple assignment:
x = value
// CIL (local): emit value; stloc.s x
// CIL (closure): ldloc env; emit value; stfld Env$N::x
// CIL (property): ldloc obj; ldstr "x"; emit value; callvirt Set

// Compound assignment:
x += value
// Equivalent to: x = x + value (with single evaluation of x for properties)

// Destructuring assignment:
// Lowered in IR phase — not handled in emission
```

### 2.10 Conditional (Ternary) Expression

```typescript
condition ? consequent : alternate
// CIL:
/* emit condition */
call bool [TsClr.Runtime]JSRuntime::ToBoolean(JSValue)
brfalse ALTERNATE
/* emit consequent */
br END
ALTERNATE:
/* emit alternate */
END:
```

---

## 3. Module Emission

Each source module emits a static class:

```
// src/utils.ts:
// export function add(a: number, b: number) { return a + b; }
// export const PI = 3.14;

.class public abstract sealed auto ansi 'TsClr.Modules.src/utils'
    extends [System.Runtime]System.Object
{
    // Module-level state
    .field private static bool $initialized
    .field private static class [TsClr.Runtime]JSValue PI

    // Exported function
    .method public hidebysig static class [TsClr.Runtime]JSValue
        'add'(
            class [TsClr.Runtime]JSValue 'this',
            class [TsClr.Runtime]JSValue a,
            class [TsClr.Runtime]JSValue b
        ) cil managed
    {
        // static path: a and b are numbers, emit direct add
        ldarg.1
        callvirt instance float64 [TsClr.Runtime]JSNumber::get_Value()
        ldarg.2
        callvirt instance float64 [TsClr.Runtime]JSNumber::get_Value()
        add
        newobj instance void [TsClr.Runtime]JSNumber::.ctor(float64)
        ret
    }

    // Module initialization (runs once, in dependency order)
    .method public hidebysig static void '$Initialize'() cil managed
    {
        ldsfld bool 'TsClr.Modules.src/utils'::$initialized
        brtrue ALREADY_INIT
        ldc.i4.1
        stsfld bool 'TsClr.Modules.src/utils'::$initialized

        // const PI = 3.14
        ldc.r8 3.14
        newobj instance void [TsClr.Runtime]JSNumber::.ctor(float64)
        stsfld class [TsClr.Runtime]JSValue 'TsClr.Modules.src/utils'::PI

        ALREADY_INIT:
        ret
    }

    // Export getters (for live bindings)
    .method public hidebysig static class [TsClr.Runtime]JSValue
        '$GetExport$PI'() cil managed
    {
        ldsfld class [TsClr.Runtime]JSValue 'TsClr.Modules.src/utils'::PI
        ret
    }
}
```

---

## 4. Entry Point Generation

The compiler generates a program entry point that bootstraps the runtime:

```
.assembly extern TsClr.Runtime { }
.assembly extern System.Runtime
{
    .publickeytoken = (B0 3F 5F 7F 11 D5 0A 3A)
}
.assembly extern System.Console
{
    .publickeytoken = (B0 3F 5F 7F 11 D5 0A 3A)
}

.assembly MyApp { .ver 1:0:0:0 }
.module MyApp.dll

.class public auto ansi beforefieldinit 'TsClr.EntryPoint'
    extends [System.Runtime]System.Object
{
    .method public hidebysig static void Main(string[] args) cil managed
    {
        .entrypoint
        .maxstack 4

        // 1. Create realm with binding providers
        call class [TsClr.Runtime]Realm
            [TsClr.Runtime]Realm::CreateDefault()

        // 2. Initialize modules in dependency order
        call void 'TsClr.Modules.src/lib'::$Initialize()
        call void 'TsClr.Modules.src/utils'::$Initialize()
        call void 'TsClr.Modules.src/index'::$Initialize()

        // 3. Run event loop until all async work completes
        call void [TsClr.Runtime]EventLoop::RunUntilComplete()

        ret
    }
}
```

---

## 5. CIL Text vs Binary Emission

### 5.1 Phase 1: .il Text Emission (MVP)

The compiler generates `.il` text files and uses `Microsoft.NET.Sdk.IL` (ilasm) to
assemble them into .NET assemblies. This is the simplest path and allows the compiler
to focus on correctness rather than binary format details.

**Advantages:**
- Human-readable output for debugging.
- ilasm handles PE headers, metadata tables, token resolution.
- `.ilproj` integrates with `dotnet build`.

**Limitations:**
- Extra process invocation (ilasm).
- String generation can be slow for large codebases.
- Limited control over optimization metadata.

### 5.2 Phase 2: Direct PE Binary Emission (Future)

For performance and self-containment, a future version will emit PE binaries
directly from TypeScript. This involves:

1. Writing the PE/COFF headers.
2. Generating the CLR metadata tables (#~, #Strings, #US, #Blob, #GUID).
3. Emitting IL method bodies as bytecode.
4. Computing RVAs and resolving metadata tokens.

This is a significant engineering effort but eliminates the ilasm dependency.
The spec for direct PE emission will be a separate document when implemented.

---

## 6. Debug Information

### 6.1 Sequence Points

The emitter generates `.line` directives in the `.il` output to map CIL
instructions back to TypeScript source positions:

```
.line 42,42 : 5,25 'src/index.ts'
ldstr "Hello"
call void [System.Console]System.Console::WriteLine(string)
```

This allows .NET debuggers to step through the original TypeScript source
(when source files are available).

### 6.2 Local Variable Names

The emitter preserves local variable names in the `.locals` directive where
possible, enabling inspection in debuggers.
