using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;

namespace TsClr.Node;

/// <summary>
/// AsyncLocalStorage from node:async_hooks. The store follows work queued while it is current.
/// </summary>
[JSExport("AsyncLocalStorage", Module = "async_hooks")]
public class AsyncLocalStorage
{
    public JSValue GetStore(JSValue[] args)
        => AsyncContext.Current.TryGetValue(this, out var store) ? (JSValue)store : JSValue.Undefined;

    /// <summary>run(store, callback, ...args)</summary>
    public JSValue Run(JSValue[] args)
        => With(AsyncContext.Current.SetItem(this, args.Length > 0 ? args[0] : JSValue.Undefined), args, 1);

    /// <summary>exit(callback, ...args)</summary>
    public JSValue Exit(JSValue[] args) => With(AsyncContext.Current.Remove(this), args, 0);

    public void EnterWith(JSValue[] args)
        => AsyncContext.Current = AsyncContext.Current.SetItem(this, args.Length > 0 ? args[0] : JSValue.Undefined);

    public void Disable(JSValue[] args) => AsyncContext.Current = AsyncContext.Current.Remove(this);

    private static JSValue With(
        System.Collections.Immutable.ImmutableDictionary<object, object> context, JSValue[] args, int callbackAt)
    {
        if (args.Length <= callbackAt || !args[callbackAt].IsCallable)
            throw new JSTypeError("The callback must be a function");

        var previous = AsyncContext.Current;
        AsyncContext.Current = context;
        try { return args[callbackAt].Call(JSValue.Undefined, args[(callbackAt + 1)..]); }
        finally { AsyncContext.Current = previous; }
    }
}
