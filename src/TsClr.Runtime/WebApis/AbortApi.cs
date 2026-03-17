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
    private static readonly Dictionary<int, CancellationTokenSource> _ctsSources = new();
    private static readonly Dictionary<int, Dictionary<string, List<JSValue>>> _signalListeners = new();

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
        controllerCtor.Set(new JSString("prototype"), controllerProto);
        realm.GlobalObject.Set(new JSString("AbortController"), controllerCtor);

        // AbortSignal constructor (not directly constructable, but register globals)
        var signalCtor = new JSFunction(
            (_, _) => throw new JSTypeError("AbortSignal is not constructable"),
            "AbortSignal", 0
        );
        signalCtor.Set(new JSString("prototype"), signalProto);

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

        realm.GlobalObject.Set(new JSString("AbortSignal"), signalCtor);
    }

    internal static JSObject CreateSignal(Realm realm, JSObject proto)
    {
        var signal = realm.CreateObject();
        signal.Prototype = proto;
        signal.Set(new JSString("aborted"), JSValue.False);
        signal.Set(new JSString("reason"), JSValue.Undefined);

        var cts = new CancellationTokenSource();
        _ctsSources[signal.GetHashCode()] = cts;
        _signalListeners[signal.GetHashCode()] = new Dictionary<string, List<JSValue>>();

        return signal;
    }

    internal static CancellationTokenSource? GetCts(JSValue signal)
    {
        if (signal is JSObject obj && _ctsSources.TryGetValue(obj.GetHashCode(), out var cts))
            return cts;
        return null;
    }

    internal static CancellationToken GetToken(JSValue signal)
    {
        var cts = GetCts(signal);
        return cts?.Token ?? CancellationToken.None;
    }

    private static void AbortSignal(JSObject signal, JSValue reason)
    {
        if (signal.Get(new JSString("aborted")).ToBoolean()) return;
        signal.Set(new JSString("aborted"), JSValue.True);
        signal.Set(new JSString("reason"), reason);

        var cts = GetCts(signal);
        if (cts != null && !cts.IsCancellationRequested)
        {
            try { cts.Cancel(); } catch { }
        }

        // Fire abort event listeners
        if (_signalListeners.TryGetValue(signal.GetHashCode(), out var listeners) &&
            listeners.TryGetValue("abort", out var list))
        {
            var evt = new JSObject();
            evt.Set(new JSString("type"), new JSString("abort"));
            evt.Set(new JSString("target"), signal);
            foreach (var cb in list.ToArray())
                cb.Call(signal, [evt]);
        }

        // Call onabort if set
        var onabort = signal.Get(new JSString("onabort"));
        if (onabort.IsCallable)
        {
            var evt = new JSObject();
            evt.Set(new JSString("type"), new JSString("abort"));
            evt.Set(new JSString("target"), signal);
            onabort.Call(signal, [evt]);
        }
    }

    private static JSObject CreateController(Realm realm, JSObject controllerProto, JSObject signalProto)
    {
        var controller = realm.CreateObject();
        controller.Prototype = controllerProto;

        var signal = CreateSignal(realm, signalProto);
        controller.Set(new JSString("signal"), signal);

        return controller;
    }

    private static JSObject CreateControllerPrototype(Realm realm, JSObject signalProto)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("abort", (thisArg, args) =>
        {
            if (thisArg is JSObject obj)
            {
                var signal = obj.Get(new JSString("signal")) as JSObject;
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
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("throwIfAborted", (thisArg, _) =>
        {
            if (thisArg is JSObject obj && obj.Get(new JSString("aborted")).ToBoolean())
            {
                var reason = obj.Get(new JSString("reason"));
                throw new JSException(reason.IsNullOrUndefined ? new JSString("AbortError") : reason);
            }
            return JSValue.Undefined;
        });

        proto.DefineMethod("addEventListener", (thisArg, args) =>
        {
            if (thisArg is JSObject obj && _signalListeners.TryGetValue(obj.GetHashCode(), out var listeners))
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
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("removeEventListener", (thisArg, args) =>
        {
            if (thisArg is JSObject obj && _signalListeners.TryGetValue(obj.GetHashCode(), out var listeners))
            {
                var type = args.Length > 0 ? args[0].ToStringJS() : "";
                var cb = args.Length > 1 ? args[1] : JSValue.Undefined;
                if (listeners.TryGetValue(type, out var list))
                    list.Remove(cb);
            }
            return JSValue.Undefined;
        }, 2);

        return proto;
    }
}
