namespace TsClr.Runtime.Operations;

/// <summary>
/// Synchronous await helper for MVP async/await support.
/// Unwraps a resolved Promise value or returns the value as-is.
/// Full async with event loop is future work.
/// </summary>
public static class AsyncHelpers
{
    /// <summary>
    /// Synchronously unwrap a Promise or return the value as-is.
    /// Called by compiled `await` expressions.
    /// </summary>
    public static JSValue AwaitSync(JSValue value)
    {
        // If it's a resolved Promise, extract the value via .then()
        var thenProp = value.Get(new JSString("then"));
        if (thenProp.IsCallable)
        {
            JSValue? result = null;
            var extractFn = new JSNativeFunction((_, args) =>
            {
                result = args.Length > 0 ? args[0] : JSValue.Undefined;
                return JSValue.Undefined;
            });

            thenProp.Call(value, [extractFn]);
            return result ?? JSValue.Undefined;
        }

        // Not a thenable — return as-is
        return value;
    }
}
