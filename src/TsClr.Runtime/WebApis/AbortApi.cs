using TsClr.Runtime.Async;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Globals;

namespace TsClr.Runtime.WebApis;

/// <summary>
///   const ac = new AbortController();
///   ac.signal.aborted  // false
///   ac.abort("reason");
///   ac.signal.aborted  // true
/// </summary>
[JSObject("AbortController")]
public class AbortControllerBinding
{
    private readonly AbortSignal _signal = new();
    private JSValue? _signalJSValue;

    public JSValue Signal => _signalJSValue ??= _signal.ToJSValue();

    public void Abort(JSValue[] args)
    {
        var reason = args.Length > 0 ? args[0] : JSValue.FromString("AbortError: The operation was aborted.");
        _signal.DoAbort(reason);
    }
}

/// <summary>
///   AbortSignal.abort("reason")  → already-aborted signal
///   AbortSignal.timeout(5000)    → signal that aborts after delay
///   signal.aborted / signal.reason / signal.throwIfAborted()
///   signal.addEventListener("abort", fn) / signal.removeEventListener("abort", fn)
/// </summary>
[JSObject("AbortSignal")]
public class AbortSignal
{
    private readonly CancellationTokenSource _cts = new();
    private readonly Dictionary<string, List<JSValue>> _listeners = new();
    private bool _aborted;
    private JSValue _reason = JSValue.Undefined;

    internal AbortSignal() { } // not constructable from JS

    [JSIgnore] public CancellationToken Token => _cts.Token;

    // === Instance (→ prototype) ===

    public bool Aborted => _aborted;
    public JSValue Reason => _reason;

    public void ThrowIfAborted()
    {
        if (_aborted)
            throw new JSException(_reason.IsNullOrUndefined ? JSValue.FromString("AbortError") : _reason);
    }

    public void AddEventListener(string type, JSValue callback)
    {
        if (!callback.IsCallable) return;
        if (!_listeners.TryGetValue(type, out var list)) { list = []; _listeners[type] = list; }
        list.Add(callback);
    }

    public void RemoveEventListener(string type, JSValue callback)
    {
        if (_listeners.TryGetValue(type, out var list)) list.Remove(callback);
    }

    // === Static (→ constructor statics) ===

    [JSAlias("abort")]
    public static JSValue AbortFactory(JSValue[] args)
    {
        var signal = new AbortSignal();
        var reason = args.Length > 0 ? args[0] : JSValue.FromString("AbortError: The operation was aborted.");
        signal.DoAbort(reason);
        return signal.ToJSValue();
    }

    public static JSValue Timeout(double ms)
    {
        var signal = new AbortSignal();
        var cts = new CancellationTokenSource();
        cts.CancelAfter((int)ms);
        cts.Token.Register(() =>
        {
            var loop = EventLoop.Current;
            Action abort = () => signal.DoAbort(JSValue.FromString("TimeoutError: The operation timed out."));
            if (loop != null) loop.EnqueueMicrotask(abort);
            else abort();
        });
        return signal.ToJSValue();
    }

    // === Internal ===

    [JSIgnore]
    internal void DoAbort(JSValue reason)
    {
        if (_aborted) return;
        _aborted = true;
        _reason = reason;

        if (!_cts.IsCancellationRequested)
            try { _cts.Cancel(); } catch { }

        if (_listeners.TryGetValue("abort", out var list))
        {
            var evt = new JSObject();
            evt.Set("type", "abort");
            foreach (var cb in list.ToArray())
                cb.Call(JSValue.Undefined, [JSValue.FromObject(evt)]);
        }
    }

    [JSIgnore]
    public JSValue ToJSValue() => JSBindingRegistry.Wrap(Realm.Current, this);

    [JSIgnore]
    public static CancellationToken GetToken(JSValue signal)
    {
        if (signal.Type == JSType.Object)
        {
            var backing = signal.AsObject().GetInternalSlot<object>("[[Backing]]");
            if (backing is AbortSignal asb) return asb.Token;
        }
        return CancellationToken.None;
    }
}
