using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Operations;

using Async;

/// <summary>
/// Helpers for compiled async/await code.
/// </summary>
public static class AsyncHelpers
{
    /// <summary>
    /// Synchronously unwrap a Promise value.
    /// If the value is a JSPromise, extracts the resolved value.
    /// If it's a thenable (has .then), calls .then synchronously.
    /// Otherwise returns the value as-is.
    /// </summary>
    /// <summary>A promise that is already fulfilled with the value (a linked import() of a module that has run)</summary>
    public static JSValue ResolvedPromise(JSValue value) => JSValue.FromObject(JSPromise.Resolved(value));

    public static JSValue AwaitSync(JSValue value)
    {
        // Real JSPromise — check if already resolved
        if (value.AsPromise() is { } promise)
        {
            if (!promise.IsPlain) return AwaitSync(JSValue.FromObject(JSPromise.Resolved(value)));

            if (promise.State == JSPromise.PromiseState.Fulfilled)
                return promise.ResultValue ?? JSValue.Undefined;
            if (promise.State == JSPromise.PromiseState.Rejected)
            {
                promise.MarkHandled();
                throw new JSException(promise.ResultValue ?? JSValue.Undefined);
            }

            // Pending — run event loop microtasks to settle it
            var loop = EventLoop.Current;
            if (loop != null)
            {
                // Pump microtasks until the promise settles
                var settled = false;
                JSValue? result = null;
                Exception? rejection = null;
                promise.Then(
                    new JSNativeFunction((_, args) => { result = args.Length > 0 ? args[0] : JSValue.Undefined; settled = true; return JSValue.Undefined; }),
                    new JSNativeFunction((_, args) => { rejection = new JSException(args.Length > 0 ? args[0] : JSValue.Undefined); settled = true; return JSValue.Undefined; })
                );

                // Pump the event loop (microtasks + macrotasks) to allow pending
                // .then callbacks and setTimeout handlers to run and settle the promise.
                // For I/O-bound promises (fetch), the event loop may be empty while we
                // wait for the Task to complete on another thread, so we also check the
                // underlying Task for completion.
                var sw = System.Diagnostics.Stopwatch.StartNew();
                while (!settled && sw.ElapsedMilliseconds < 30000)
                {
                    loop.PumpOnce();
                    if (settled) break;
                    // Check if the promise settled outside the event loop
                    // (e.g. from a thread pool thread via Task.Run)
                    if (promise.State != JSPromise.PromiseState.Pending)
                    {
                        // Re-pump to process the .then callback
                        loop.PumpMicrotasks();
                        if (settled) break;
                    }
                    Thread.Sleep(1);
                }

                if (rejection != null) throw rejection;
                return result ?? JSValue.Undefined;
            }

            // No event loop — try direct extraction
            if (promise.Task.IsCompletedSuccessfully)
                return promise.Task.Result;
            return JSValue.Undefined;
        }

        // Generic thenable check; null and undefined have no properties to ask for
        if (!value.IsObject) return value;
        var thenProp = value.TsClrGet(new JSString("then"));
        if (thenProp.IsCallable)
        {
            // Followed as a promise would be: its then runs in a microtask and may settle later or reject
            return AwaitSync(JSValue.FromObject(JSPromise.Resolved(value)));
        }

        // Not a thenable — return as-is
        return value;
    }
}
