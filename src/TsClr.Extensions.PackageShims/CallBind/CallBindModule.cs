using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Extensions.PackageShims.CallBind;

/// <summary>
/// Built-in compatible implementation of 'call-bind' npm package.
///   var callBind = require('call-bind');
///   var boundFn = callBind(fn, thisArg);
/// </summary>
[JSExport(Module = "call-bind")]
public static class CallBindModule
{
    [JSExport("default")]
    public static JSValue CallBind(JSValue[] args)
    {
        var fn = args.Length > 0 ? args[0] : JSValue.Undefined;
        var thisArg = args.Length > 1 ? args[1] : JSValue.Undefined;

        return JSValue.FromObject(new JSNativeFunction((_, callArgs) =>
            fn.Call(thisArg, callArgs)));
    }
}
