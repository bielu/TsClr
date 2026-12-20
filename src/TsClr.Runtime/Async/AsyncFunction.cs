using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Async;

/// <summary>
/// What a compiled async function calls. Its body is a method that .NET suspends and resumes itself (runtime async), so
/// here is only what JavaScript adds: the promise the caller gets, and that the rest after an await runs as a microtask.
/// </summary>
public static class AsyncFunction
{
    /// <summary>The promise to wait for: the value itself if it is one, as Promise.resolve does</summary>
    public static JSPromise ToAwait(JSValue value) => value.AsPromise() is { IsPlain: true } promise ? promise : JSPromise.Resolved(value);

    /// <summary>What await gives once the promise has settled: its value, or its reason as an exception</summary>
    public static JSValue Result(JSPromise promise)
    {
        if (promise.State != JSPromise.PromiseState.Rejected) return promise.ResultValue ?? JSValue.Undefined;
        promise.MarkHandled(); // the body of a loop, which may have ended before anything waited for it
        throw ToThrow(promise.ResultValue ?? JSValue.Undefined);
    }

    /// <summary>Any exception, in a variable of the compiled code until its finally block has run</summary>
    private sealed class CaughtException(Exception exception) : JSObject
    {
        public Exception Exception => exception;
    }

    public static JSValue Caught(Exception exception) => JSValue.FromObject(new CaughtException(exception));

    public static JSValue Rethrow(JSValue caught)
    {
        System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw(((CaughtException)caught.AsObject()).Exception);
        return JSValue.Undefined;
    }

    private static Exception ToThrow(JSValue reason) =>
        reason.IsObject && reason.AsObject() is CaughtException caught ? caught.Exception : new JSException(reason);

    /// <summary>Ends an async function that threw</summary>
    public static void Fail(JSPromise promise, Exception exception)
    {
        if (exception is JSException thrown) promise.Reject(thrown.ErrorValue);
        // return() of the generator around the body of a loop: the loop, which awaits the body, throws it on
        else if (exception is Operations.GeneratorReturnException) promise.Reject(Caught(exception));
        // Not a JavaScript error but a fault of the program or the runtime: nobody looks at the task, so it must not end there
        else if (EventLoop.Current is { } loop) loop.EnqueueMicrotask(() => System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw(exception));
        else System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw(exception);
    }
}
