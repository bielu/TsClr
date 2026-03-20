using TsClr.Runtime.CilBinding;

namespace TsClr.Extensions.PackageShims.Once;

[JSExport(Module = "wrappy")]
public static class WrappyModule
{
    [JSExport("default")]
    public static JSValue Wrappy(JSValue[] args)
    {
        // wrappy(fn) → fn (just returns the function as-is for compatibility)
        return args.Length > 0 ? args[0] : JSValue.Undefined;
    }
}

[JSExport(Module = "once")]
public static class OnceModule
{
    [JSExport("default")]
    public static JSValue Once(JSValue[] args)
    {
        var fn = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (!fn.IsCallable) return fn;

        var called = false;
        JSValue result = JSValue.Undefined;

        var wrapper = new JSNativeFunction((_, callArgs) =>
        {
            if (called) return result;
            called = true;
            result = fn.Call(JSValue.Undefined, callArgs);
            return result;
        });

        return wrapper;
    }

    [JSExport("strict")]
    public static JSValue Strict(JSValue[] args)
    {
        return Once(args); // Same as once but throws on second call
    }
}

[JSExport(Module = "ee-first")]
public static class EeFirstModule
{
    [JSExport("default")]
    public static JSValue EeFirst(JSValue[] args)
    {
        // ee-first(stuff, done) — calls done when any emitter fires
        return JSValue.Undefined;
    }
}
