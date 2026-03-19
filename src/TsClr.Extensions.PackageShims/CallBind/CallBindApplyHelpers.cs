using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Extensions.PackageShims.CallBind;

/// <summary>
/// Built-in compatible implementation of 'call-bind-apply-helpers' npm package.
///   var callBindBasic = require('call-bind-apply-helpers');
///   var bound = callBindBasic([fn]);           // -> fn.call(undefined, ...)
///   var bound = callBindBasic([fn, thisArg]);  // -> fn.call(thisArg, ...)
/// The first argument is an ARRAY [fn] or [fn, thisArg].
/// </summary>
[JSExport(Module = "call-bind-apply-helpers")]
public static class CallBindApplyHelpers
{
    [JSExport("default")]
    public static JSValue Apply(JSValue[] args)
    {
        // args[0] is an array: [fn] or [fn, thisArg]
        JSValue fn = JSValue.Undefined;
        JSValue thisArg = JSValue.Undefined;

        if (args.Length > 0 && args[0].AsArray() is { } arr)
        {
            fn = arr.ArrayLength > 0 ? arr.GetIndex(0) : JSValue.Undefined;
            thisArg = arr.ArrayLength > 1 ? arr.GetIndex(1) : JSValue.Undefined;
        }
        else if (args.Length > 0)
        {
            fn = args[0]; // Fallback: treat first arg as function directly
            thisArg = args.Length > 1 ? args[1] : JSValue.Undefined;
        }

        return JSValue.FromObject(new JSNativeFunction((_, callArgs) =>
            fn.Call(thisArg, callArgs)));
    }
}
