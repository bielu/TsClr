using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.WebApis;

/// <summary>
///   const ac = new AbortController();
///   ac.signal.aborted  // false
///   ac.abort("reason");
///   ac.signal.aborted  // true
/// </summary>
[JSExport("AbortController")]
public class AbortController : JSObject
{
    private readonly AbortSignal _signal = new();

    public AbortSignal Signal => _signal;

    public void Abort(JSValue[] args)
    {
        var reason = args.Length > 0 ? args[0] : JSErrorHelper.CreateErrorObject("AbortError", "This operation was aborted");
        _signal.DoAbort(reason);
    }
}

/// <summary>
///   AbortSignal.abort("reason")  → already-aborted signal
///   AbortSignal.timeout(5000)    → signal that aborts after delay
///   AbortSignal.any([a, b])      → signal that aborts with the first of them
///   signal.aborted / signal.reason / signal.throwIfAborted()
///   signal.addEventListener("abort", fn) / signal.removeEventListener("abort", fn)
/// </summary>
[JSExport("AbortSignal")]
public class AbortSignal : EventTargetBinding
{
    private readonly CancellationTokenSource _cts = new();
    private readonly List<AbortSignal> _dependents = new(); // the AbortSignal.any() signals that follow this one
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
            throw new JSException(_reason.IsNullOrUndefined ? JSErrorHelper.CreateErrorObject("AbortError", "This operation was aborted") : _reason);
    }

    // === Static (→ constructor statics) ===

    [JSExport("abort")]
    public static AbortSignal AbortFactory(JSValue[] args)
    {
        var signal = new AbortSignal();
        var reason = args.Length > 0 ? args[0] : JSErrorHelper.CreateErrorObject("AbortError", "This operation was aborted");
        signal.DoAbort(reason);
        return signal;
    }

    public static AbortSignal Timeout(double ms)
    {
        var signal = new AbortSignal();
        void Abort() => signal.DoAbort(JSErrorHelper.CreateErrorObject("TimeoutError", "The operation was aborted due to timeout"));
        // On the thread of the script, where its listeners have to run. As in Node the timer keeps no process alive.
        if (EventLoop.Current is { } loop) loop.SetTimeout(Abort, (int)ms, keepAlive: false);
        else signal._cts.Token.Register(Abort); // no loop, no script that listens: only the token matters
        if (EventLoop.Current == null) signal._cts.CancelAfter((int)ms);
        return signal;
    }

    /// <summary>AbortSignal.any(signals): aborts with the reason (the same value) of the first of them that aborts</summary>
    public static AbortSignal Any(JSValue[] args)
    {
        var sources = new List<AbortSignal>();
        foreach (var value in Operations.JSRuntime.Iterate(args.Length > 0 ? args[0] : JSValue.Undefined))
        {
            if (!value.IsObject || value.AsObject() is not AbortSignal source)
                throw new JSTypeError("The signals must be instances of AbortSignal");
            sources.Add(source);
        }

        var signal = new AbortSignal();
        if (sources.Find(s => s._aborted) is { } aborted)
        {
            signal.DoAbort(aborted._reason);
            return signal;
        }
        foreach (var source in sources) source._dependents.Add(signal);
        return signal;
    }

    // === Internal ===

    [JSIgnore]
    internal void DoAbort(JSValue reason)
    {
        if (_aborted) return;
        // All signals that follow are aborted before any listener runs, as the DOM specification orders it
        var aborted = new List<AbortSignal>();
        Mark(reason, aborted);
        foreach (var signal in aborted)
        {
            try { signal._cts.Cancel(); } catch { }
            signal.DispatchEvent([JSValue.FromObject(new Event("abort"))]);
        }
    }

    private void Mark(JSValue reason, List<AbortSignal> aborted)
    {
        if (_aborted) return;
        _aborted = true;
        _reason = reason;
        aborted.Add(this);
        foreach (var dependent in _dependents) dependent.Mark(reason, aborted);
        _dependents.Clear();
    }

    [JSIgnore]
    public JSValue ToJSValue() => JSValue.FromObject(this);

    [JSIgnore]
    public static CancellationToken GetToken(JSValue signal)
    {
        if (signal.IsObject && signal.AsObject() is AbortSignal abort) return abort.Token;
        return CancellationToken.None;
    }
}
