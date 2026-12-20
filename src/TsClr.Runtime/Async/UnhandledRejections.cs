using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Async;

/// <summary>
/// Promises that reject while nothing waits for them, for process.on("unhandledRejection") and "rejectionHandled".
/// Nothing is kept unless a program listens.
/// </summary>
public static class UnhandledRejections
{
    /// <summary>Gets the name of the event and its arguments. Null while nothing listens</summary>
    public static Action<string, JSValue[]>? Listener { get; set; }

    [ThreadStatic] private static List<JSPromise>? _rejected;
    [ThreadStatic] private static List<JSPromise>? _handledLate;

    internal static void Rejected(JSPromise promise) => (_rejected ??= []).Add(promise);
    internal static void HandledLate(JSPromise promise) => (_handledLate ??= []).Add(promise);

    /// <summary>At the end of a turn of the event loop, with its microtasks done: whether a listener ran, which may have queued more</summary>
    internal static bool Report()
    {
        var reported = false;
        if (Take(ref _handledLate) is { } handled)
        {
            foreach (var promise in handled) Emit("rejectionHandled", JSValue.FromObject(promise));
        }
        if (Take(ref _rejected) is { } rejected)
        {
            foreach (var promise in rejected)
            {
                if (promise.IsHandled) continue;
                promise.ReportedUnhandled = true;
                Emit("unhandledRejection", promise.ResultValue ?? JSValue.Undefined, JSValue.FromObject(promise));
            }
        }
        return reported;

        void Emit(string name, params JSValue[] args)
        {
            reported = true;
            Listener?.Invoke(name, args);
        }
    }

    private static List<JSPromise>? Take(ref List<JSPromise>? list)
    {
        var taken = list;
        list = null;
        return taken;
    }
}
