# 12 — Optimization

---

## 1. Overview

TsClr applies optimizations at multiple stages:

1. **IR-level** — Rewrites on the TsClr-IR before CIL emission.
2. **CIL-level** — Choosing efficient CIL patterns during emission.
3. **Runtime-level** — Inline caching, hidden classes, DLR call sites.
4. **.NET JIT** — The CLR's JIT compiler applies its own optimizations to the
   emitted CIL (inlining, loop unrolling, bounds check elimination, etc.).

The compiler's optimization strategy is to emit clean, idiomatic CIL and let
the .NET JIT do the heavy lifting, while focusing TsClr-specific effort on
reducing the overhead of the dynamic path.

---

## 2. Type-Directed Optimization (Static Path)

The single most impactful optimization is using TypeScript's static types to
emit direct CLR operations instead of JSValue dispatch.

### 2.1 Numeric Fast Path

```typescript
function dot(a: number[], b: number[]): number {
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
        sum += a[i] * b[i];
    }
    return sum;
}
```

Because `a`, `b`, `sum`, and `i` are all typed:

- `sum` and `i` → CIL `float64` locals (no boxing)
- `a[i]` → direct array element access (if `a` is a statically-typed JSArray)
- `a[i] * b[i]` → CIL `mul` instruction
- `sum += ...` → CIL `add` instruction
- Loop control → `ldc.i4` / `clt` / `brtrue` (native int comparison)

**Savings:** No JSValue allocation per numeric operation. No virtual dispatch.
No prototype chain lookup.

### 2.2 String Fast Path

```typescript
function greet(name: string): string {
    return "Hello, " + name + "!";
}
```

When both operands of `+` are `string`:

```
ldstr "Hello, "
ldarg.1               // name (CLR string)
call string System.String::Concat(string, string)
ldstr "!"
call string System.String::Concat(string, string)
ret
```

No JSValue allocation. Direct `System.String` operations.

### 2.3 Boolean Fast Path

```typescript
function isAdult(age: number): boolean {
    return age >= 18;
}
```

```
ldarg.1     // age (float64)
ldc.r8 18
clt
ldc.i4.0
ceq         // !(age < 18) == age >= 18
ret         // returns bool
```

### 2.4 When Static Path Cannot Apply

The compiler falls back to the dynamic path when:

- Type is `any`, `unknown`, or a complex union.
- Expression involves `eval()`.
- Expression uses `arguments` in sloppy mode.
- Property access is on a structurally-typed object without a known shape.
- Function call target is not statically resolvable.

---

## 3. Inline Caching (IC)

For dynamic property access, the runtime uses inline caching via .NET's
`System.Dynamic` infrastructure.

### 3.1 DLR CallSite Architecture

TsClr leverages the .NET Dynamic Language Runtime (DLR) `System.Dynamic`
infrastructure, the same proven caching system used by IronPython, IronRuby,
and C# `dynamic`.

The DLR provides **three-level caching** at each dynamic operation site:

| Level | Location | Capacity | Lookup Cost |
|-------|----------|----------|-------------|
| L0 | `CallSite.Target` delegate | 1 entry | ~10ns (single type check) |
| L1 | Per call-site rule array | 10 rules | Linear scan |
| L2 | Per binder (shared across sites) | 128 rules | Linear scan |

Each cache entry is a **Rule**: a `(test, implementation)` pair compiled as
expression trees. Rule compilation costs ~80µs but amortizes over thousands
of cache hits at ~10ns each.

### 3.2 Monomorphic IC

```typescript
function getX(obj: any): any {
    return obj.x;    // unknown shape at compile time
}
```

The first time this executes with an object of a particular shape, the DLR
creates a rule that checks the shape and directly accesses the property offset.
Subsequent calls with objects of the same shape use the L0 cache (O(1)).

```csharp
// Emission uses CallSite:
private static CallSite<Func<CallSite, JSValue, JSValue>> getX_site =
    CallSite<Func<CallSite, JSValue, JSValue>>.Create(
        new JSGetMemberBinder("x"));

// At call site (hot path — L0 hit):
var result = getX_site.Target(getX_site, obj);

// The JSGetMemberBinder is a TsClr-specific binder extending DynamicMetaObjectBinder:
public class JSGetMemberBinder : GetMemberBinder
{
    public JSGetMemberBinder(string name) : base(name, ignoreCase: false) { }

    public override DynamicMetaObject FallbackGetMember(
        DynamicMetaObject target, DynamicMetaObject? errorSuggestion)
    {
        // Generate a rule:
        // IF target.Shape == cachedShape THEN target.properties[offset]
        // ELSE update cache (L1/L2 fallback)
        // ...
    }
}
```

### 3.3 Polymorphic IC

If a call site sees objects with multiple different shapes, the IC becomes
polymorphic (caching up to N shapes, typically 4-8). Beyond that, it
degenerates to a megamorphic stub (full dictionary lookup).

### 3.3 Hidden Classes (Shapes)

The runtime assigns each object a "shape" (also called "hidden class" or "map")
that describes its property layout:

```csharp
public class ObjectShape
{
    public int ShapeId { get; }
    public Dictionary<string, int> PropertyOffsets { get; }
    public ObjectShape? Transition(string newProperty) { ... }
}
```

When a new property is added to an object, it transitions to a new shape.
Objects with the same property addition history share the same shape, enabling
IC to work efficiently.

---

## 4. Tree Shaking (Dead Code Elimination)

### 4.1 Module-Level Tree Shaking

The compiler performs module-level tree shaking by:

1. Starting from the entry module's exports.
2. Walking the import graph.
3. Marking all reachable exports/functions/classes.
4. Eliminating modules and exports that are never imported.

### 4.2 Function-Level Tree Shaking

Within a module, unreachable top-level declarations are eliminated:

```typescript
export function used() { return 1; }
function unused() { return 2; }   // eliminated if never called
const config = { x: 1 };          // eliminated if never referenced
```

### 4.3 Side-Effect Analysis

Modules imported for side effects (`import "./setup"`) cannot be tree-shaken.
The compiler respects `package.json` `"sideEffects": false` to enable more
aggressive elimination.

---

## 5. Constant Folding

The compiler evaluates constant expressions at compile time:

```typescript
const SIZE = 1024 * 1024;           // → 1048576
const GREETING = "Hello" + " " + "World";  // → "Hello World"
const FLAG = true && false;          // → false
const X = 2 ** 10;                   // → 1024
```

CIL emission: `ldc.i4 1048576` instead of `ldc.i4 1024; ldc.i4 1024; mul`.

---

## 6. Inlining Hints

### 6.1 Small Function Inlining

Functions with small bodies (configurable threshold, default 32 IL bytes) are
candidates for inlining at the IR level:

```typescript
function square(x: number): number { return x * x; }

const result = square(5);
// Inlined to: const result = 5 * 5;
// Further folded to: const result = 25;
```

The .NET JIT also performs its own inlining, but IR-level inlining can unlock
additional optimizations (constant folding, dead code elimination).

### 6.2 CIL Inlining Attributes

For functions the compiler doesn't inline at IR level, it can hint to the JIT:

```
.method public hidebysig static float64 square(float64 x) cil managed
{
    .custom instance void [System.Runtime]System.Runtime.CompilerServices.MethodImplAttribute::.ctor(valuetype System.Runtime.CompilerServices.MethodImplOptions) = (
        01 00 00 01 00 00 00 00  // MethodImplOptions.AggressiveInlining
    )
    ldarg.0
    ldarg.0
    mul
    ret
}
```

---

## 7. Escape Analysis for JSValue Boxing

When a JSValue is created but never escapes the current method (never stored
to a field, never passed to a dynamic call, never returned), the allocation
can potentially be eliminated:

```typescript
function compute(x: number): number {
    const temp = x + 1;    // If this were dynamic, it would create JSNumber
    return temp * 2;
}
```

If the compiler can prove `temp` stays on the static path end-to-end, no
JSValue allocation occurs. This analysis runs during IR construction.

---

## 8. Devirtualization

When the compiler knows the exact type of an object at a call site, it can
replace virtual calls with direct calls:

```typescript
class Dog {
    speak(): string { return "Woof"; }
}

const d = new Dog();
d.speak();  // compiler knows d is exactly Dog, not a subclass
```

Instead of `callvirt`, emit `call`:

```
ldloc.s d
call instance string Dog::speak()
```

---

## 9. Loop Optimizations

### 9.1 Array Iteration Fast Path

```typescript
const arr: number[] = [1, 2, 3, 4, 5];
for (const x of arr) { ... }
```

Instead of going through the full iterator protocol, the compiler can detect
that `arr` is a typed array and emit a direct index loop:

```
// Optimized: direct indexed loop (no iterator object allocation)
ldc.i4.0
stloc.s i
br CONDITION
LOOP_BODY:
  ldloc.s arr
  ldloc.s i
  call instance JSValue JSArray::GetIndex(int32)
  stloc.s x
  // ... body ...
  ldloc.s i
  ldc.i4.1
  add
  stloc.s i
CONDITION:
  ldloc.s i
  ldloc.s arr
  call instance int32 JSArray::get_Length()
  clt
  brtrue LOOP_BODY
```

### 9.2 For-in Optimization

For objects with known shapes, `for...in` can skip the dynamic property
enumeration and iterate over known property names directly.

---

## 10. Compilation Modes

### 10.1 Debug Mode

- No inlining.
- No constant folding.
- No tree shaking.
- Full TDZ checks.
- Sequence points for every statement.
- Local variables named for debugging.

### 10.2 Release Mode

- Full inlining.
- Constant folding.
- Tree shaking.
- TDZ checks only where needed.
- Sequence points at statement boundaries only.
- `[MethodImpl(AggressiveOptimization)]` on hot methods.

### 10.3 Size Mode

- Aggressive tree shaking.
- Aggressive inlining (to reduce call overhead).
- Single-assembly output (no satellite assemblies).
- IL stripping (remove unused metadata).

---

## 11. Profile-Guided Optimization (Future)

A future version may support PGO:

1. **Instrumented build:** Emit instrumentation to count call site shapes,
   branch frequencies, and allocation sites.
2. **Profile collection:** Run the instrumented build with representative workloads.
3. **Optimized build:** Use profile data to guide:
   - IC site megamorphic/monomorphic decisions.
   - Branch ordering.
   - Inlining decisions.
   - Speculative optimizations with deoptimization guards.

This leverages .NET's own PGO infrastructure (`DOTNET_TieredPGO`).
