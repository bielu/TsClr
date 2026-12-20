using System.Collections.Immutable;

namespace TsClr.Runtime.Async;

/// <summary>
/// The values AsyncLocalStorage holds for the code that is running. Work that is queued
/// takes the values current at that moment with it, as in Node. .NET's AsyncLocal does not
/// do this here, because callbacks run from the event loop's own queues.
/// </summary>
public static class AsyncContext
{
    [ThreadStatic]
    private static ImmutableDictionary<object, object>? _current;

    public static ImmutableDictionary<object, object> Current
    {
        get => _current ?? ImmutableDictionary<object, object>.Empty;
        set => _current = value;
    }

    /// <summary>A callback that runs with the values current now, whenever it is called</summary>
    public static Action Bind(Action callback)
    {
        var captured = Current;
        return () => Run(callback, captured);
    }

    /// <summary>Runs it with these values, and puts the present ones back</summary>
    public static void Run(Action callback, ImmutableDictionary<object, object> context)
    {
        var previous = Current;
        Current = context;
        try { callback(); }
        finally { Current = previous; }
    }
}
