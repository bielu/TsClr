namespace TsClr.Runtime.Async;

/// <summary>
/// Real Promise implementation backed by TaskCompletionSource.
/// Callbacks run as microtasks on the EventLoop.
/// </summary>
public class JSPromise : JSObject
{
    internal TaskCompletionSource<JSValue> Tcs { get; } = new();
    internal Task<JSValue> Task => Tcs.Task;

    public enum PromiseState { Pending, Fulfilled, Rejected }
    public PromiseState State { get; internal set; } = PromiseState.Pending;
    public JSValue? ResultValue { get; internal set; }

    /// <summary>
    /// Create a Promise from an executor: new Promise((resolve, reject) => { ... })
    /// </summary>
    public static JSPromise FromExecutor(JSValue executor)
    {
        var promise = new JSPromise();
        var realm = Environment.Realm.Current;
        promise.Prototype = realm.ObjectPrototype;

        if (executor.IsCallable)
        {
            var resolve = new JSNativeFunction((_, args) =>
            {
                if (promise.State != PromiseState.Pending) return Undefined;
                var value = args.Length > 0 ? args[0] : Undefined;
                promise.Resolve(value);
                return Undefined;
            }, "resolve");

            var reject = new JSNativeFunction((_, args) =>
            {
                if (promise.State != PromiseState.Pending) return Undefined;
                var reason = args.Length > 0 ? args[0] : Undefined;
                promise.Reject(reason);
                return Undefined;
            }, "reject");

            try { executor.Call(Undefined, [resolve, reject]); }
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
        if (value is JSPromise otherPromise)
        {
            otherPromise.Then(
                new JSNativeFunction((_, args) => { Resolve(args.Length > 0 ? args[0] : Undefined); return Undefined; }),
                new JSNativeFunction((_, args) => { Reject(args.Length > 0 ? args[0] : Undefined); return Undefined; })
            );
            return;
        }

        State = PromiseState.Fulfilled;
        ResultValue = value;
        Tcs.TrySetResult(value);
    }

    /// <summary>
    /// Reject this promise with a reason.
    /// </summary>
    public void Reject(JSValue reason)
    {
        if (State != PromiseState.Pending) return;
        State = PromiseState.Rejected;
        ResultValue = reason;
        Tcs.TrySetException(new JSException(reason));
    }

    /// <summary>
    /// .then(onFulfilled, onRejected) — returns a new Promise.
    /// Callbacks are scheduled as microtasks.
    /// </summary>
    public JSPromise Then(JSValue? onFulfilled = null, JSValue? onRejected = null)
    {
        var next = new JSPromise
        {
            // Inherit prototype from this promise so .then chains have the same methods
            Prototype = this.Prototype
        };

        void ScheduleCallback()
        {
            var loop = EventLoop.Current;
            Action handler = () =>
            {
                try
                {
                    if (State == PromiseState.Fulfilled)
                    {
                        if (onFulfilled != null && onFulfilled.IsCallable)
                        {
                            var result = onFulfilled.Call(Undefined, [ResultValue ?? Undefined]);
                            next.Resolve(result);
                        }
                        else
                        {
                            next.Resolve(ResultValue ?? Undefined);
                        }
                    }
                    else if (State == PromiseState.Rejected)
                    {
                        if (onRejected != null && onRejected.IsCallable)
                        {
                            var result = onRejected.Call(Undefined, [ResultValue ?? Undefined]);
                            next.Resolve(result);
                        }
                        else
                        {
                            next.Reject(ResultValue ?? Undefined);
                        }
                    }
                }
                catch (JSException ex)
                {
                    next.Reject(ex.ErrorValue);
                }
            };

            if (loop != null)
                loop.EnqueueMicrotask(handler);
            else
                handler(); // No event loop — run synchronously (fallback)
        }

        if (State != PromiseState.Pending)
        {
            // Already settled — schedule microtask immediately
            ScheduleCallback();
        }
        else
        {
            // Pending — schedule when settled.
            // Use the current SynchronizationContext so the continuation
            // routes through the event loop's microtask queue.
            var ctx = SynchronizationContext.Current;
            if (ctx != null)
            {
                Tcs.Task.ContinueWith(_ => ScheduleCallback(),
                    TaskScheduler.FromCurrentSynchronizationContext());
            }
            else
            {
                Tcs.Task.ContinueWith(_ => ScheduleCallback());
            }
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
            if (thisArg is JSPromise p)
            {
                var onFulfilled = args.Length > 0 ? args[0] : null;
                var onRejected = args.Length > 1 ? args[1] : null;
                return p.Then(onFulfilled, onRejected);
            }
            return Undefined;
        }, 2);

        proto.DefineMethod("catch", (thisArg, args) =>
        {
            if (thisArg is JSPromise p)
                return p.Then(null, args.Length > 0 ? args[0] : null);
            return Undefined;
        }, 1);

        proto.DefineMethod("finally", (thisArg, args) =>
        {
            if (thisArg is JSPromise p)
            {
                var onFinally = args.Length > 0 ? args[0] : null;
                return p.Then(
                    new JSNativeFunction((_, a) =>
                    {
                        if (onFinally?.IsCallable == true) onFinally.Call(Undefined, []);
                        return a.Length > 0 ? a[0] : Undefined;
                    }),
                    new JSNativeFunction((_, a) =>
                    {
                        if (onFinally?.IsCallable == true) onFinally.Call(Undefined, []);
                        throw new JSException(a.Length > 0 ? a[0] : Undefined);
                    })
                );
            }
            return Undefined;
        }, 1);
    }

    /// <summary>
    /// Promise.resolve(value)
    /// </summary>
    public static JSPromise Resolved(JSValue value)
    {
        var p = new JSPromise
        {
            Prototype = Environment.Realm.Current.ObjectPrototype
        };
        p.Resolve(value);
        return p;
    }

    /// <summary>
    /// Promise.reject(reason)
    /// </summary>
    public static JSPromise Rejected(JSValue reason)
    {
        var p = new JSPromise
        {
            Prototype = Environment.Realm.Current.ObjectPrototype
        };
        p.Reject(reason);
        return p;
    }

    public override string ToStringJS() => "[object Promise]";
}
