using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Async;

/// <summary>
/// What a compiled async function calls. Its body is a method that .NET suspends and resumes itself (runtime async), so
/// here is only what JavaScript adds: the promise the caller gets, and that the rest after an await runs as a microtask.
/// </summary>
public static class AsyncFunction
{
    /// <summary>The promise to wait for: the value itself if it is one, as Promise.resolve does</summary>
    public static JSPromise ToAwait(JSValue value) => value.AsPromise() ?? JSPromise.Resolved(value);

    /// <summary>What await gives once the promise has settled: its value, or its reason as an exception</summary>
    public static JSValue Result(JSPromise promise) => promise.State == JSPromise.PromiseState.Rejected
        ? throw new JSException(promise.ResultValue ?? JSValue.Undefined)
        : promise.ResultValue ?? JSValue.Undefined;

    /// <summary>Ends an async function that threw</summary>
    public static void Fail(JSPromise promise, Exception exception)
    {
        if (exception is JSException thrown) promise.Reject(thrown.ErrorValue);
        // Not a JavaScript error but a fault of the program or the runtime: nobody looks at the task, so it must not end there
        else if (EventLoop.Current is { } loop) loop.EnqueueMicrotask(() => System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw(exception));
        else System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw(exception);
    }
}
