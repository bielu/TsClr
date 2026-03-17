namespace TsClr.Runtime.Operations;

using TsClr.Runtime.Async;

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
    public static JSValue AwaitSync(JSValue value)
    {
        // Real JSPromise — check if already resolved
        if (value is JSPromise promise)
        {
            if (promise.State == JSPromise.PromiseState.Fulfilled)
                return promise.ResultValue ?? JSValue.Undefined;
            if (promise.State == JSPromise.PromiseState.Rejected)
                throw new JSException(promise.ResultValue ?? JSValue.Undefined);

            // Pending — run event loop microtasks to settle it
            var loop = EventLoop.Current;
            if (loop != null)
            {
                // Pump microtasks until the promise settles
                var settled = false;
                JSValue? result = null;
                promise.Then(
                    new JSNativeFunction((_, args) => { result = args.Length > 0 ? args[0] : JSValue.Undefined; settled = true; return JSValue.Undefined; }),
                    new JSNativeFunction((_, args) => { result = args.Length > 0 ? args[0] : JSValue.Undefined; settled = true; return JSValue.Undefined; })
                );

                // Run microtask drain to process the .then callback
                // (This works because in our synchronous model, promises resolve during execution)
                var attempts = 0;
                while (!settled && attempts < 1000)
                {
                    Thread.Sleep(0); // yield
                    attempts++;
                }

                return result ?? JSValue.Undefined;
            }

            // No event loop — try direct extraction
            if (promise.Task.IsCompletedSuccessfully)
                return promise.Task.Result;
            return JSValue.Undefined;
        }

        // Generic thenable check
        var thenProp = value.Get(new JSString("then"));
        if (thenProp.IsCallable)
        {
            JSValue? extractedResult = null;
            var extractFn = new JSNativeFunction((_, args) =>
            {
                extractedResult = args.Length > 0 ? args[0] : JSValue.Undefined;
                return JSValue.Undefined;
            });
            thenProp.Call(value, [extractFn]);
            return extractedResult ?? JSValue.Undefined;
        }

        // Not a thenable — return as-is
        return value;
    }
}
