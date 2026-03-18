using TsClr.Runtime;
using TsClr.Runtime.Async;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// AbortController and AbortSignal Web APIs.
/// Backed by CancellationTokenSource.
/// </summary>
public static class AbortApi
{
    private const string CtsSlot = "[[CancellationTokenSource]]";
    private const string SignalListenersSlot = "[[SignalListeners]]";

    public static void Install(Realm realm)
    {
        var signalProto = CreateSignalPrototype(realm);
        var controllerProto = CreateControllerPrototype(realm, signalProto);

        // AbortController constructor
        var controllerCtor = new JSFunction(
            (_, args) => CreateController(realm, controllerProto, signalProto),
            (args, _) => CreateController(realm, controllerProto, signalProto),
            "AbortController", 0
        );
        controllerCtor.Set("prototype", controllerProto);
        realm.GlobalObject.Set("AbortController", controllerCtor);

        // AbortSignal constructor (not directly constructable, but register globals)
        var signalCtor = new JSFunction(
            (_, _) => throw new JSTypeError("AbortSignal is not constructable"),
            "AbortSignal", 0
        );
        signalCtor.Set("prototype", signalProto);

        // AbortSignal.abort(reason?)
        signalCtor.DefineMethod("abort", (_, args) =>
        {
            var signal = CreateSignal(realm, signalProto);
            var reason = args.Length > 0 ? args[0] : new JSString("AbortError: The operation was aborted.");
            AbortSignal(signal, reason);
            return signal;
        }, 1);

        // AbortSignal.timeout(ms)
        signalCtor.DefineMethod("timeout", (_, args) =>
        {
            var ms = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            var signal = CreateSignal(realm, signalProto);
            var cts = GetCts(signal);
            if (cts != null)
            {
                cts.CancelAfter(ms);
                cts.Token.Register(() =>
                {
                    var loop = EventLoop.Current;
                    if (loop != null)
                    {
                        loop.EnqueueMicrotask(() =>
                            AbortSignal(signal, new JSString("TimeoutError: The operation timed out.")));
                    }
                    else
                    {
                        AbortSignal(signal, new JSString("TimeoutError: The operation timed out."));
                    }
                });
            }
            return signal;
        }, 1);

        realm.GlobalObject.Set("AbortSignal", signalCtor);
    }

    internal static JSObject CreateSignal(Realm realm, JSObject proto)
    {
        var signal = realm.CreateObject();
        signal.Prototype = proto;
        signal.Set("aborted", JSValue.False);
        signal.Set("reason", JSValue.Undefined);

        var cts = new CancellationTokenSource();
        signal.SetInternalSlot(CtsSlot, cts);
        signal.SetInternalSlot(SignalListenersSlot, new Dictionary<string, List<JSValue>>());

        return signal;
    }

    internal static CancellationTokenSource? GetCts(JSValue signal)
    {
        if (signal.Type == JSType.Object && signal.AsObject() is JSObject obj)
            return obj.GetInternalSlot<CancellationTokenSource>(CtsSlot);
        return null;
    }

    internal static CancellationToken GetToken(JSValue signal)
    {
        var cts = GetCts(signal);
        return cts?.Token ?? CancellationToken.None;
    }

    private static void AbortSignal(JSObject signal, JSValue reason)
    {
        if (signal.Get("aborted").ToBoolean()) return;
        signal.Set("aborted", JSValue.True);
        signal.Set("reason", reason);

        var cts = GetCts(signal);
        if (cts != null && !cts.IsCancellationRequested)
        {
            try { cts.Cancel(); } catch { }
        }

        // Fire abort event listeners
        var listeners = signal.GetInternalSlot<Dictionary<string, List<JSValue>>>(SignalListenersSlot);
        if (listeners != null && listeners.TryGetValue("abort", out var list))
        {
            var evt = new JSObject();
            evt.Set("type", "abort");
            evt.Set("target", signal);
            foreach (var cb in list.ToArray())
                cb.Call(signal, [evt]);
        }

        // Call onabort if set
        var onabort = signal.Get("onabort");
        if (onabort.IsCallable)
        {
            var evt = new JSObject();
            evt.Set("type", "abort");
            evt.Set("target", signal);
            onabort.Call(signal, [evt]);
        }
    }

    private static JSObject CreateController(Realm realm, JSObject controllerProto, JSObject signalProto)
    {
        var controller = realm.CreateObject();
        controller.Prototype = controllerProto;

        var signal = CreateSignal(realm, signalProto);
        controller.Set("signal", signal);

        return controller;
    }

    private static JSObject CreateControllerPrototype(Realm realm, JSObject signalProto)
    {
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        proto.DefineMethod("abort", (thisArg, args) =>
        {
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
            {
                var signalVal = obj.Get("signal");
                var signal = signalVal.Type == JSType.Object ? signalVal.AsObject() : null;
                if (signal != null)
                {
                    var reason = args.Length > 0 ? args[0] : new JSString("AbortError: The operation was aborted.");
                    AbortSignal(signal, reason);
                }
            }
            return JSValue.Undefined;
        }, 1);

        return proto;
    }

    private static JSObject CreateSignalPrototype(Realm realm)
    {
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        proto.DefineMethod("throwIfAborted", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj && obj.Get("aborted").ToBoolean())
            {
                var reason = obj.Get("reason");
                throw new JSException(reason.IsNullOrUndefined ? new JSString("AbortError") : reason);
            }
            return JSValue.Undefined;
        });

        proto.DefineMethod("addEventListener", (thisArg, args) =>
        {
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
            {
                var listeners = obj.GetInternalSlot<Dictionary<string, List<JSValue>>>(SignalListenersSlot);
                if (listeners != null)
                {
                    var type = args.Length > 0 ? args[0].ToStringJS() : "";
                    var cb = args.Length > 1 ? args[1] : JSValue.Undefined;
                    if (!cb.IsCallable) return JSValue.Undefined;
                    if (!listeners.TryGetValue(type, out var list))
                    {
                        list = new List<JSValue>();
                        listeners[type] = list;
                    }
                    list.Add(cb);
                }
            }
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("removeEventListener", (thisArg, args) =>
        {
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
            {
                var listeners = obj.GetInternalSlot<Dictionary<string, List<JSValue>>>(SignalListenersSlot);
                if (listeners != null)
                {
                    var type = args.Length > 0 ? args[0].ToStringJS() : "";
                    var cb = args.Length > 1 ? args[1] : JSValue.Undefined;
                    if (listeners.TryGetValue(type, out var list))
                        list.Remove(cb);
                }
            }
            return JSValue.Undefined;
        }, 2);

        return proto;
    }
}
