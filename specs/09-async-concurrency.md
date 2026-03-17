# 09 — Async & Concurrency

---

## 1. Overview

JavaScript's concurrency model is based on a single-threaded event loop with
microtasks and macrotasks. TsClr implements this model on top of .NET's Task
Parallel Library (TPL) and custom scheduling.

---

## 2. Event Loop Architecture

```
┌──────────────────────────────────────────────────────────┐
│                     TsClr Event Loop                      │
│                                                          │
│  ┌─────────────────┐    ┌──────────────────────────────┐ │
│  │  Microtask Queue │    │  Macrotask Queue             │ │
│  │  (FIFO)          │    │  (Priority-sorted)           │ │
│  │                  │    │                              │ │
│  │  • Promise.then  │    │  • setTimeout callbacks     │ │
│  │  • queueMicro    │    │  • setInterval callbacks    │ │
│  │  • MutationObs.  │    │  • I/O completions          │ │
│  │  • process.next  │    │  • setImmediate (Node)      │ │
│  └────────┬─────────┘    └──────────────┬───────────────┘ │
│           │                             │                 │
│  ┌────────▼─────────────────────────────▼───────────────┐ │
│  │              Event Loop Tick                          │ │
│  │                                                      │ │
│  │  1. Execute current synchronous code                 │ │
│  │  2. Drain ALL microtasks (including any new ones     │ │
│  │     enqueued during step 2)                          │ │
│  │  3. Execute ONE macrotask                            │ │
│  │  4. Goto step 2                                      │ │
│  └──────────────────────────────────────────────────────┘ │
│                                                          │
│  ┌──────────────────────────────────────────────────────┐ │
│  │  .NET Integration Layer                              │ │
│  │                                                      │ │
│  │  • Custom SynchronizationContext                     │ │
│  │  • Custom TaskScheduler                              │ │
│  │  • Bridges Task continuations → microtask queue      │ │
│  └──────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘
```

### 2.1 Implementation

```csharp
public class EventLoop
{
    private readonly Queue<Action> microtaskQueue = new();
    private readonly PriorityQueue<TimerEntry, long> macrotaskQueue = new();
    private readonly Stopwatch clock = Stopwatch.StartNew();

    // Install as the SynchronizationContext for the main thread
    public void Install()
    {
        SynchronizationContext.SetSynchronizationContext(
            new EventLoopSynchronizationContext(this));
    }

    public void EnqueueMicrotask(Action task) => microtaskQueue.Enqueue(task);

    public int SetTimeout(Action callback, int delayMs)
    {
        var id = NextTimerId();
        var fireAt = clock.ElapsedMilliseconds + delayMs;
        macrotaskQueue.Enqueue(new TimerEntry(id, callback), fireAt);
        return id;
    }

    public void RunUntilComplete()
    {
        while (microtaskQueue.Count > 0 || macrotaskQueue.Count > 0 || HasPendingIO())
        {
            // 1. Drain all microtasks
            DrainMicrotasks();

            // 2. Execute one macrotask (if its time has come)
            if (macrotaskQueue.TryPeek(out var entry, out var fireAt))
            {
                if (fireAt <= clock.ElapsedMilliseconds)
                {
                    macrotaskQueue.Dequeue();
                    entry.Callback();
                    continue;   // Go back to drain microtasks
                }
            }

            // 3. If no ready tasks, wait for I/O or next timer
            WaitForNextEvent();
        }
    }

    private void DrainMicrotasks()
    {
        while (microtaskQueue.Count > 0)
        {
            var task = microtaskQueue.Dequeue();
            task();
        }
    }
}
```

### 2.2 SynchronizationContext Bridge

A custom `SynchronizationContext` ensures that `.NET Task` continuations are
routed through the event loop's microtask queue:

```csharp
public class EventLoopSynchronizationContext : SynchronizationContext
{
    private readonly EventLoop loop;

    public override void Post(SendOrPostCallback d, object? state)
    {
        loop.EnqueueMicrotask(() => d(state));
    }

    public override void Send(SendOrPostCallback d, object? state)
    {
        // Synchronous send — execute immediately if on event loop thread
        if (Thread.CurrentThread == loop.Thread)
            d(state);
        else
            throw new InvalidOperationException("Cannot synchronously send to event loop from another thread");
    }
}
```

This means that when a CLR `Task` completes and its continuation runs, it runs
as a microtask — exactly matching how Promise resolution works.

---

## 3. Promises

### 3.1 Promise → Task Bridge

```csharp
public class JSPromise : JSObject
{
    internal TaskCompletionSource<JSValue> tcs = new();
    internal Task<JSValue> Task => tcs.Task;
    internal PromiseState State { get; private set; } = PromiseState.Pending;
    internal JSValue Result { get; private set; }

    // new Promise((resolve, reject) => { ... })
    public JSPromise(JSFunction executor)
    {
        var resolve = new JSNativeFunction((_, args) => {
            if (State != PromiseState.Pending) return JSValue.Undefined;
            State = PromiseState.Fulfilled;
            Result = args.Length > 0 ? args[0] : JSValue.Undefined;
            tcs.SetResult(Result);
            return JSValue.Undefined;
        });

        var reject = new JSNativeFunction((_, args) => {
            if (State != PromiseState.Pending) return JSValue.Undefined;
            State = PromiseState.Rejected;
            Result = args.Length > 0 ? args[0] : JSValue.Undefined;
            tcs.SetException(new JSException(Result));
            return JSValue.Undefined;
        });

        try { executor.Call(JSValue.Undefined, new[] { resolve, reject }); }
        catch (JSException ex) { reject.Call(JSValue.Undefined, new[] { ex.ErrorValue }); }
    }

    // .then(onFulfilled, onRejected)
    public JSPromise Then(JSValue onFulfilled, JSValue onRejected)
    {
        return new JSPromise((resolve, reject) => {
            // Enqueue microtask when this promise settles
            Task.ContinueWith(t => {
                EventLoop.Current.EnqueueMicrotask(() => {
                    try {
                        var handler = t.IsCompletedSuccessfully ? onFulfilled : onRejected;
                        if (!handler.IsCallable()) {
                            // pass through
                            if (t.IsCompletedSuccessfully) resolve(t.Result);
                            else reject(((JSException)t.Exception.InnerException).ErrorValue);
                        } else {
                            var result = handler.Call(JSValue.Undefined, new[] {
                                t.IsCompletedSuccessfully ? t.Result : ((JSException)t.Exception.InnerException).ErrorValue
                            });
                            resolve(result);  // handles thenables via resolution procedure
                        }
                    } catch (JSException ex) {
                        reject(ex.ErrorValue);
                    }
                });
            });
        });
    }
}
```

---

## 4. Async Functions

### 4.1 Compilation Strategy

Async functions compile to state machine classes, similar to how the C# compiler
handles `async`/`await`. Each `await` expression is a suspension point.

```typescript
async function fetchData(url: string): Promise<string> {
    const response = await fetch(url);
    const text = await response.text();
    return text.toUpperCase();
}
```

### 4.2 State Machine Structure

```
.class private sealed auto ansi 'ASM$fetchData'
    extends [System.Runtime]System.Object
{
    // State
    .field private int32 state              // -1 = initial, 0+ = awaiting, -2 = done
    .field private class [TsClr.Runtime]JSPromise resultPromise
    .field private class [TsClr.Runtime]JSValue resolveFunc
    .field private class [TsClr.Runtime]JSValue rejectFunc

    // Parameters (captured)
    .field private string url

    // Locals (promoted to fields across await points)
    .field private class [TsClr.Runtime]JSValue response
    .field private class [TsClr.Runtime]JSValue text

    .method public hidebysig instance void MoveNext() cil managed
    {
        .try
        {
            // Switch on state:
            ldarg.0
            ldfld int32 ASM$fetchData::state
            switch (STATE_0, STATE_1)

            // STATE_INITIAL (-1):
            // const response = await fetch(url);
            ldarg.0
            ldfld string ASM$fetchData::url
            call class [TsClr.Runtime]JSValue [TsClr.Runtime]Builtins::Fetch(string)
            // → returns JSPromise
            // Set state = 0
            // Register continuation: promise.then(MoveNext)
            // return (suspend)

            STATE_0:
            // Resume: response is now the resolved value
            // const text = await response.text();
            // Set state = 1
            // Register continuation
            // return (suspend)

            STATE_1:
            // Resume: text is now the resolved value
            // return text.toUpperCase();
            // → resolve the result promise
            // state = -2 (done)

            leave END
        }
        catch [TsClr.Runtime]JSException
        {
            // reject the result promise with the error
            leave END
        }
        END:
        ret
    }
}

// The original async function creates the state machine and starts it:
.method public hidebysig static class [TsClr.Runtime]JSPromise
    'fetchData'(class [TsClr.Runtime]JSValue 'this', string url) cil managed
{
    // Create state machine
    newobj instance void ASM$fetchData::.ctor()
    dup
    ldarg.1
    stfld string ASM$fetchData::url
    // Create result promise
    // Set state = -1
    // Call MoveNext() to start
    // Return result promise
}
```

### 4.3 Await Semantics

`await expr` compiles to:
1. Evaluate `expr`.
2. If result is a thenable (has `.then` method), call `result.then(resume, reject)`.
3. If result is not a thenable, resume immediately with the value.
4. Save state, register continuation, suspend.

This matches the ES spec exactly — `await 42` resolves immediately (via a microtask).

---

## 5. Generators and Async Generators

### 5.1 Generator State Machine

```typescript
function* fibonacci() {
    let a = 0, b = 1;
    while (true) {
        yield a;
        [a, b] = [b, a + b];
    }
}
```

Compiles to a state machine class implementing the iterator protocol:

```csharp
// Pseudo-C#:
class SM_fibonacci : JSObject, IJSIterator
{
    int state = 0;
    double a, b;

    JSValue Next(JSValue sentValue)
    {
        switch (state)
        {
            case 0:
                a = 0; b = 1;
                state = 1;
                goto case 1;
            case 1:
                state = 2;
                return IteratorResult(JSNumber.From(a), done: false);  // yield a
            case 2:
                var temp = a;
                a = b;
                b = temp + b;
                state = 1;
                goto case 1;
        }
        return IteratorResult(JSValue.Undefined, done: true);
    }

    JSValue Return(JSValue value) { state = -1; return IteratorResult(value, done: true); }
    JSValue Throw(JSValue error) { throw new JSException(error); }
}
```

### 5.2 `yield*` Delegation

```typescript
function* delegating() {
    yield* otherGenerator();
}
```

Lowered to an inner loop that forwards `next`/`return`/`throw` calls to the
inner iterator.

### 5.3 Async Generator State Machine

Combines generator suspension with async awaiting. Each `yield` produces a
`Promise<IteratorResult>` and each `await` is a suspension point.

---

## 6. Timer Functions

### 6.1 setTimeout / setInterval / clearTimeout / clearInterval

These are not ES spec functions but are universally expected. They are registered
as global functions:

```csharp
// Registered on GlobalObject by the default binding provider:
globalObject.Set("setTimeout", new JSNativeFunction((_, args) => {
    var callback = args[0] as JSFunction;
    var delay = args.Length > 1 ? (int)args[1].ToNumber() : 0;
    var id = EventLoop.Current.SetTimeout(() => callback.Call(JSValue.Undefined, Array.Empty<JSValue>()), delay);
    return JSNumber.From(id);
}));

globalObject.Set("setInterval", new JSNativeFunction((_, args) => {
    var callback = args[0] as JSFunction;
    var interval = args.Length > 1 ? (int)args[1].ToNumber() : 0;
    var id = EventLoop.Current.SetInterval(() => callback.Call(JSValue.Undefined, Array.Empty<JSValue>()), interval);
    return JSNumber.From(id);
}));
```

### 6.2 queueMicrotask

```csharp
globalObject.Set("queueMicrotask", new JSNativeFunction((_, args) => {
    var callback = args[0] as JSFunction;
    EventLoop.Current.EnqueueMicrotask(
        () => callback.Call(JSValue.Undefined, Array.Empty<JSValue>()));
    return JSValue.Undefined;
}));
```

---

## 7. Interaction with .NET async

### 7.1 Calling async CLR methods

When TS code calls a .NET `async Task<T>` method:

```typescript
import { File } from "clr:System.IO";
const text = await File.ReadAllTextAsync("test.txt");
```

The `Task<string>` returned by the CLR method is automatically wrapped in a
`JSPromise`. The event loop's `SynchronizationContext` ensures the continuation
runs on the event loop thread.

### 7.2 CLR code consuming TS Promises

When C# code calls a TsClr async function, it receives a `Task<JSValue>`:

```csharp
// C#:
Task<JSValue> result = myTsModule.FetchDataAsync("url");
JSValue data = await result;
```

### 7.3 Thread Safety

The event loop runs on a single thread (matching JS semantics). All JS code
executes on this thread. CLR async operations (I/O, timers) complete on
thread pool threads but their continuations are marshaled back to the event
loop thread via the `SynchronizationContext`.

**Worker threads** (if supported) get their own event loop and communicate
via message passing (structured clone + transferables), matching the Web Worker
model.

---

## 8. for-await-of

```typescript
for await (const chunk of readStream) {
    process(chunk);
}
```

Lowers to:

```
const iterator = readStream[Symbol.asyncIterator]();
try {
    while (true) {
        const result = await iterator.next();
        if (result.done) break;
        const chunk = result.value;
        process(chunk);
    }
} finally {
    if (iterator.return) await iterator.return();
}
```

Each `await` suspends the async function's state machine.

---

## 9. Promise Combinators

All combinators implemented in the runtime:

| Method | Behavior |
|--------|----------|
| `Promise.all(iterable)` | Resolves when all resolve; rejects on first rejection |
| `Promise.allSettled(iterable)` | Resolves when all settle (never rejects) |
| `Promise.any(iterable)` | Resolves on first fulfillment; rejects with AggregateError if all reject |
| `Promise.race(iterable)` | Settles with first settled promise |

Each uses `Task.WhenAll` / `Task.WhenAny` internally, bridged through the
microtask queue.

---

## 10. Unhandled Rejection Tracking

The runtime tracks promises that are rejected but have no `.catch()` handler.
After each microtask drain, it checks for unhandled rejections and:

1. Fires a `"unhandledrejection"` event (if event target is available).
2. Logs a warning to stderr.
3. In Node.js compat mode, emits `process.on("unhandledRejection")`.
