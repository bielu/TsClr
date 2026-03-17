namespace TsClr.Runtime.Builtins;

/// <summary>
/// Basic Promise implementation backed by synchronous resolution.
/// Full async event loop integration is future work.
/// </summary>
public static class PromiseConstructor
{
    public static void Install(Environment.Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("then", (thisArg, args) =>
        {
            var onFulfilled = args.Length > 0 && args[0].IsCallable ? args[0] : null;
            var onRejected = args.Length > 1 && args[1].IsCallable ? args[1] : null;

            var state = GetState(thisArg);
            if (state == null) return JSValue.Undefined;

            if (state.Settled && state.Fulfilled && onFulfilled != null)
            {
                try
                {
                    var result = onFulfilled.Call(JSValue.Undefined, [state.Value!]);
                    return CreateResolved(realm, proto, result);
                }
                catch (JSException ex)
                {
                    return CreateRejected(realm, proto, ex.ErrorValue);
                }
            }
            else if (state.Settled && !state.Fulfilled && onRejected != null)
            {
                var result = onRejected.Call(JSValue.Undefined, [state.Value!]);
                return CreateResolved(realm, proto, result);
            }

            // If not settled, store callbacks (simplified — no microtask queue)
            return thisArg;
        }, 2);

        proto.DefineMethod("catch", (thisArg, args) =>
        {
            var onRejected = args.Length > 0 ? args[0] : JSValue.Undefined;
            return thisArg.Get(new JSString("then")).Call(thisArg, [JSValue.Undefined, onRejected]);
        }, 1);

        var ctor = new JSFunction(
            (_, args) =>
            {
                var executor = args.Length > 0 ? args[0] : null;
                return CreateFromExecutor(realm, proto, executor);
            },
            (args, _) =>
            {
                var executor = args.Length > 0 ? args[0] : null;
                return CreateFromExecutor(realm, proto, executor);
            },
            "Promise", 1
        );

        ctor.DefineMethod("resolve", (_, args) =>
        {
            var value = args.Length > 0 ? args[0] : JSValue.Undefined;
            return CreateResolved(realm, proto, value);
        }, 1);

        ctor.DefineMethod("reject", (_, args) =>
        {
            var reason = args.Length > 0 ? args[0] : JSValue.Undefined;
            return CreateRejected(realm, proto, reason);
        }, 1);

        // Promise.withResolvers() — ES2024
        ctor.DefineMethod("withResolvers", (_, __) =>
        {
            var result = realm.CreateObject();
            JSValue? resolveFn = null;
            JSValue? rejectFn = null;

            var promise = CreateFromExecutor(realm, proto, new JSNativeFunction((_, args) =>
            {
                resolveFn = args.Length > 0 ? args[0] : JSValue.Undefined;
                rejectFn = args.Length > 1 ? args[1] : JSValue.Undefined;
                return JSValue.Undefined;
            }));

            result.Set(new JSString("promise"), promise);
            result.Set(new JSString("resolve"), resolveFn ?? JSValue.Undefined);
            result.Set(new JSString("reject"), rejectFn ?? JSValue.Undefined);
            return result;
        }, 0);

        // Promise.all, Promise.allSettled, Promise.any, Promise.race (basic stubs)
        ctor.DefineMethod("all", (_, args) =>
        {
            var iterable = args.Length > 0 ? args[0] : JSValue.Undefined;
            if (iterable is JSArray arr)
            {
                var results = realm.CreateArray();
                for (int i = 0; i < arr.ArrayLength; i++)
                {
                    var item = arr.GetIndex(i);
                    var thenProp = item.Get(new JSString("then"));
                    if (thenProp.IsCallable)
                    {
                        // Synchronously resolve
                        JSValue? val = null;
                        thenProp.Call(item, [new JSNativeFunction((__, a) => { val = a.Length > 0 ? a[0] : JSValue.Undefined; return JSValue.Undefined; })]);
                        results.Push(val ?? JSValue.Undefined);
                    }
                    else
                    {
                        results.Push(item);
                    }
                }
                return CreateResolved(realm, proto, results);
            }
            return CreateResolved(realm, proto, realm.CreateArray());
        }, 1);

        ctor.Set(new JSString("prototype"), proto);
        realm.GlobalObject.Set(new JSString("Promise"), ctor);
    }

    private class PromiseState
    {
        public bool Settled;
        public bool Fulfilled;
        public JSValue? Value;
    }

    private static readonly Dictionary<int, PromiseState> _states = new();

    private static PromiseState? GetState(JSValue obj) =>
        _states.TryGetValue(obj.GetHashCode(), out var s) ? s : null;

    private static JSObject CreateFromExecutor(Environment.Realm realm, JSObject proto, JSValue? executor)
    {
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        var state = new PromiseState();
        _states[obj.GetHashCode()] = state;

        if (executor != null && executor.IsCallable)
        {
            var resolve = new JSNativeFunction((_, args) =>
            {
                if (!state.Settled)
                {
                    state.Settled = true;
                    state.Fulfilled = true;
                    state.Value = args.Length > 0 ? args[0] : JSValue.Undefined;
                }
                return JSValue.Undefined;
            }, "resolve");

            var reject = new JSNativeFunction((_, args) =>
            {
                if (!state.Settled)
                {
                    state.Settled = true;
                    state.Fulfilled = false;
                    state.Value = args.Length > 0 ? args[0] : JSValue.Undefined;
                }
                return JSValue.Undefined;
            }, "reject");

            try { executor.Call(JSValue.Undefined, [resolve, reject]); }
            catch (JSException ex) { reject.Call(JSValue.Undefined, [ex.ErrorValue]); }
        }

        return obj;
    }

    private static JSObject CreateResolved(Environment.Realm realm, JSObject proto, JSValue value)
    {
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        _states[obj.GetHashCode()] = new PromiseState { Settled = true, Fulfilled = true, Value = value };
        return obj;
    }

    private static JSObject CreateRejected(Environment.Realm realm, JSObject proto, JSValue reason)
    {
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        _states[obj.GetHashCode()] = new PromiseState { Settled = true, Fulfilled = false, Value = reason };
        return obj;
    }
}
