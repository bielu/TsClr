using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Extensions.PackageShims.GetIntrinsic;

namespace TsClr.Extensions.PackageShims.CallBind;

/// <summary>
/// Built-in compatible implementation of 'call-bound' npm package.
///   var callBound = require('call-bound');
///   var $indexOf = callBound('String.prototype.indexOf');
///   $indexOf("hello world", "world") // -> 6
/// </summary>
[JSExport(Module = "call-bound")]
public static class CallBoundModule
{
    [JSExport("default")]
    public static JSValue CallBound(JSValue[] args)
    {
        var name = args.Length > 0 ? args[0].ToStringJS() : "";
        var allowMissing = args.Length > 1 && args[1].ToBoolean();

        // Resolve the intrinsic by name (e.g. "String.prototype.indexOf")
        var fn = GetIntrinsicModule.GetIntrinsic(new[] { JSValue.FromString("%" + name + "%"), JSValue.FromBool(allowMissing) });

        if (fn.IsNullOrUndefined || !fn.IsCallable)
        {
            if (allowMissing) return JSValue.Undefined;
            throw new JSTypeError($"intrinsic {name} is not a function");
        }

        // Return a bound version that calls fn.call(thisArg, ...)
        return JSValue.FromObject(new JSNativeFunction((_, callArgs) =>
        {
            var thisArg = callArgs.Length > 0 ? callArgs[0] : JSValue.Undefined;
            var restArgs = callArgs.Length > 1 ? callArgs[1..] : System.Array.Empty<JSValue>();
            return fn.Call(thisArg, restArgs);
        }));
    }
}
