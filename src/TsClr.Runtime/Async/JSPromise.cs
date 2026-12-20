using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Async;

/// <summary>
/// Real Promise implementation backed by TaskCompletionSource.
/// Callbacks run as microtasks on the EventLoop.
/// </summary>
public class JSPromise : JSObject, System.Runtime.CompilerServices.ICriticalNotifyCompletion
{
    /// <summary>Cache the Promise prototype so Resolved/Rejected can use it.</summary>
    internal static JSObject? CachedPrototype { get; set; }

    public JSPromise() => Prototype = CachedPrototype ?? Environment.Realm.Current?.ObjectPrototype;

    /// <summary>The promise as a task, made when it is asked for: hardly any is</summary>
    internal Task<JSValue> Task
    {
        get
        {
            if (_tcs == null)
            {
                _tcs = new();
                Complete();
            }
            return _tcs.Task;
        }
    }

    private TaskCompletionSource<JSValue>? _tcs;

    private void Complete()
    {
        if (_tcs == null) return;
        if (State == PromiseState.Fulfilled) _tcs.TrySetResult(ResultValue ?? JSValue.Undefined);
        else if (State == PromiseState.Rejected) _tcs.TrySetException(new JSException(ResultValue ?? JSValue.Undefined));
    }

    public enum PromiseState { Pending, Fulfilled, Rejected }
    public PromiseState State { get; internal set; } = PromiseState.Pending;

    // Reactions wait here while the promise is pending and are queued as microtasks the moment it settles (§27.2.1.4),
    // so a reaction runs one tick after the settling, as in Node
    private List<Action>? _reactions;

    /// <summary>
    /// Whether this is a promise of Promise itself. One of a subclass is asked through its then, which the subclass may have
    /// replaced, as that of an API client does that sends its request when somebody waits.
    /// </summary>
    internal bool IsPlain => ReferenceEquals(Prototype, CachedPrototype);

    /// <summary>What then() of a subclass returns: one of the subclass, unless its Symbol.species says otherwise. It does not go through the constructor</summary>
    private JSObject? PrototypeOfNext()
    {
        var species = TsClrGet("constructor").TsClrGet(JSValue.FromSymbol(JSSymbol.Species));
        return species.IsCallable && species.TsClrGet("prototype") is { IsObject: true } prototype ? prototype.AsObject() : Prototype;
    }

    /// <summary>Whether something waits for this promise, or has read its reason; otherwise a rejection is an unhandled one</summary>
    internal bool IsHandled { get; private set; }
    internal bool ReportedUnhandled { get; set; }

    internal void MarkHandled()
    {
        if (IsHandled) return;
        IsHandled = true;
        if (ReportedUnhandled) UnhandledRejections.HandledLate(this);
    }

    private void FlushReactions()
    {
        var reactions = _reactions;
        _reactions = null;
        if (reactions == null) return;
        foreach (var reaction in reactions) reaction();
    }
    public JSValue? ResultValue { get; internal set; }

    /// <summary>
    /// Create a Promise from an executor: new Promise((resolve, reject) => { ... })
    /// </summary>
    public static JSPromise FromExecutor(JSValue executor)
    {
        var promise = new JSPromise();

        if (executor.IsCallable)
        {
            var resolve = new JSNativeFunction((_, args) =>
            {
                if (promise.State != PromiseState.Pending) return JSValue.Undefined;
                var value = args.Length > 0 ? args[0] : JSValue.Undefined;
                promise.Resolve(value);
                return JSValue.Undefined;
            }, "resolve");

            var reject = new JSNativeFunction((_, args) =>
            {
                if (promise.State != PromiseState.Pending) return JSValue.Undefined;
                var reason = args.Length > 0 ? args[0] : JSValue.Undefined;
                promise.Reject(reason);
                return JSValue.Undefined;
            }, "reject");

            try { executor.Call(JSValue.Undefined, [resolve, reject]); }
            catch (JSException ex) { promise.Reject(ex.ErrorValue); }
        }

        return promise;
    }

    /// <summary>
    /// Resolve this promise with a value.
    /// </summary>
    public void Resolve(JSValue value)
    {
        if (State != PromiseState.Pending) return;

        // If value is a thenable, chain to it
        if (value.AsPromise() is { } otherPromise && (otherPromise.IsPlain || ReferenceEquals(otherPromise, this)))
        {
            if (ReferenceEquals(otherPromise, this))
            {
                Reject(new JSTypeError("Chaining cycle detected for promise").ErrorValue);
                return;
            }
            // NewPromiseResolveThenableJob (§27.2.2.2): the then of the other promise is called from a microtask, so
            // following a promise takes two ticks after it settles, not one
            var loop = EventLoop.Current;
            void Follow() => otherPromise.Then(
                new JSNativeFunction((_, args) => { Resolve(args.Length > 0 ? args[0] : JSValue.Undefined); return JSValue.Undefined; }),
                new JSNativeFunction((_, args) => { Reject(args.Length > 0 ? args[0] : JSValue.Undefined); return JSValue.Undefined; })
            );
            if (loop != null) loop.EnqueueMicrotask(Follow); else Follow();
            return;
        }

        // Any other object with a callable then is adopted too (§27.2.1.3.2): its then runs in a microtask with
        // functions that settle this promise, the first call winning
        if (value.IsObject)
        {
            if (ReferenceEquals(value.AsObject(), this))
            {
                Reject(new JSTypeError("Chaining cycle detected for promise").ErrorValue);
                return;
            }
            JSValue then;
            try { then = value.AsObject().TsClrGet("then"); }
            catch (JSException ex) { Reject(ex.ErrorValue); return; }
            if (then.IsCallable)
            {
                var thenable = value;
                EventLoop.Current!.EnqueueMicrotask(() =>
                {
                    var called = false;
                    var resolveFn = new JSNativeFunction((_, args) =>
                    {
                        if (called) return JSValue.Undefined;
                        called = true;
                        Resolve(args.Length > 0 ? args[0] : JSValue.Undefined);
                        return JSValue.Undefined;
                    }, "resolve", 1);
                    var rejectFn = new JSNativeFunction((_, args) =>
                    {
                        if (called) return JSValue.Undefined;
                        called = true;
                        Reject(args.Length > 0 ? args[0] : JSValue.Undefined);
                        return JSValue.Undefined;
                    }, "reject", 1);
                    try { then.Call(thenable, [resolveFn, rejectFn]); }
                    catch (JSException ex) { if (!called) { called = true; Reject(ex.ErrorValue); } }
                });
                return;
            }
        }

        State = PromiseState.Fulfilled;
        ResultValue = value;
        FlushReactions();
        Complete();
    }

    /// <summary>A thenable that is not a promise, as a promise that follows it; anything else unchanged</summary>
    internal static JSValue Adopt(JSValue value)
    {
        if (!value.IsObject || value.AsPromise() is { IsPlain: true }) return value;
        JSValue then;
        try { then = value.AsObject().TsClrGet("then"); } catch (JSException) { return value; }
        return then.IsCallable ? JSValue.FromObject(Resolved(value)) : value;
    }

    /// <summary>
    /// Reject this promise with a reason.
    /// </summary>
    public void Reject(JSValue reason)
    {
        if (State != PromiseState.Pending) return;
        State = PromiseState.Rejected;
        ResultValue = reason;
        if (!IsHandled && UnhandledRejections.Listener != null) UnhandledRejections.Rejected(this);
        FlushReactions();
        Complete();
    }

    public bool IsSettled => State != PromiseState.Pending;

    /// <summary>Runs the continuation inside the call that settles this promise, not as a microtask after it. Only while it is pending</summary>
    internal void OnSettledAtOnce(Action continuation)
    {
        MarkHandled();
        (_reactions ??= new()).Add(AsyncContext.Bind(continuation));
    }

    /// <summary>How .NET waits for this promise when a compiled async function awaits it</summary>
    public void UnsafeOnCompleted(Action continuation) => OnSettled(continuation);
    public void OnCompleted(Action continuation) => OnSettled(continuation);

    /// <summary>Queues a continuation as a microtask once this promise has settled: what await needs, without the promise then returns</summary>
    public void OnSettled(Action continuation)
    {
        MarkHandled();
        var context = AsyncContext.Current;
        if (State != PromiseState.Pending && EventLoop.Current is { } now)
        {
            now.EnqueueMicrotask(continuation, context);
            return;
        }
        void Queue() { if (EventLoop.Current is { } loop) loop.EnqueueMicrotask(continuation, context); else AsyncContext.Run(continuation, context); }
        if (State == PromiseState.Pending) (_reactions ??= new(1)).Add(Queue);
        else Queue();
    }

    /// <summary>
    /// .then(onFulfilled, onRejected) — returns a new Promise.
    /// Callbacks are scheduled as microtasks.
    /// </summary>
    public JSPromise Then(JSValue? onFulfilled = null, JSValue? onRejected = null)
    {
        MarkHandled();
        var next = new JSPromise
        {
            Prototype = IsPlain ? Prototype : PrototypeOfNext()
        };

        // A reaction runs in the context that registered it, not the one that settles the promise
        var context = AsyncContext.Current;

        void ScheduleCallback()
        {
            var loop = EventLoop.Current;
            var handler = () =>
            {
                try
                {
                    if (State == PromiseState.Fulfilled)
                    {
                        if (onFulfilled is { IsCallable: true })
                        {
                            var result = onFulfilled.Value.Call(JSValue.Undefined, [ResultValue ?? JSValue.Undefined]);
                            next.Resolve(result);
                        }
                        else
                        {
                            next.Resolve(ResultValue ?? JSValue.Undefined);
                        }
                    }
                    else if (State == PromiseState.Rejected)
                    {
                        if (onRejected is { IsCallable: true })
                        {
                            var result = onRejected.Value.Call(JSValue.Undefined, [ResultValue ?? JSValue.Undefined]);
                            next.Resolve(result);
                        }
                        else
                        {
                            next.Reject(ResultValue ?? JSValue.Undefined);
                        }
                    }
                }
                catch (JSException ex)
                {
                    next.Reject(ex.ErrorValue);
                }
            };

            if (loop != null) loop.EnqueueMicrotask(handler, context);
            else AsyncContext.Run(handler, context); // No event loop — run synchronously (fallback)
        }

        if (State != PromiseState.Pending)
        {
            // Already settled — schedule microtask immediately
            ScheduleCallback();
        }
        else
        {
            // Pending: queued as a microtask by whatever settles this promise
            (_reactions ??= new(1)).Add(ScheduleCallback);
        }

        return next;
    }

    /// <summary>
    /// Install .then, .catch, .finally on the prototype.
    /// </summary>
    public static void InstallPrototypeMethods(JSObject proto)
    {
        proto.DefineMethod("then", (thisArg, args) =>
        {
            if (thisArg.AsPromise() is { } p)
            {
                var onFulfilled = args.Length > 0 ? (JSValue?)args[0] : null;
                var onRejected = args.Length > 1 ? (JSValue?)args[1] : null;
                return p.Then(onFulfilled, onRejected);
            }
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("catch", (thisArg, args) =>
        {
            if (thisArg.AsPromise() is { } p)
                return InvokeThen(p, null, args.Length > 0 ? (JSValue?)args[0] : null);
            return JSValue.Undefined;
        }, 1);

        proto.DefineMethod("finally", (thisArg, args) =>
        {
            if (thisArg.AsPromise() is { } p)
            {
                var onFinally = args.Length > 0 ? (JSValue?)args[0] : null;
                if (onFinally is not { IsCallable: true }) return InvokeThen(p, onFinally, onFinally);
                // §27.2.5.3.1 and .2: the callback's result is awaited before the original value or reason passes on, which takes
                // the extra ticks Node takes
                return InvokeThen(p,
                    new JSNativeFunction((_, a) =>
                    {
                        var value = a.Length > 0 ? a[0] : JSValue.Undefined;
                        var result = onFinally.Value.Call(JSValue.Undefined, []);
                        return JSValue.FromObject(ResolveValue(result).Then(new JSNativeFunction((_, _) => value)));
                    }),
                    new JSNativeFunction((_, a) =>
                    {
                        var reason = a.Length > 0 ? a[0] : JSValue.Undefined;
                        var result = onFinally.Value.Call(JSValue.Undefined, []);
                        return JSValue.FromObject(ResolveValue(result).Then(new JSNativeFunction((_, _) => throw new JSException(reason))));
                    })
                );
            }
            return JSValue.Undefined;
        }, 1);
    }

    /// <summary>Promise.resolve(value): a promise is returned as it is, anything else is wrapped</summary>
    private static JSPromise ResolveValue(JSValue value) => value.AsPromise() is { IsPlain: true } promise ? promise : Resolved(value);

    /// <summary>promise.then(…), which a subclass may have replaced</summary>
    private static JSValue InvokeThen(JSPromise promise, JSValue? onFulfilled, JSValue? onRejected) => promise.IsPlain
        ? promise.Then(onFulfilled, onRejected)
        : promise.TsClrGet("then").Call(promise, [onFulfilled ?? JSValue.Undefined, onRejected ?? JSValue.Undefined]);

    /// <summary>
    /// Promise.resolve(value)
    /// </summary>
    public static JSPromise Resolved(JSValue value)
    {
        var p = new JSPromise();
        p.Resolve(value);
        return p;
    }

    /// <summary>
    /// Promise.reject(reason)
    /// </summary>
    public static JSPromise Rejected(JSValue reason)
    {
        var p = new JSPromise();
        p.Reject(reason);
        return p;
    }

    public override string ToStringJS() => "[object Promise]";
}
