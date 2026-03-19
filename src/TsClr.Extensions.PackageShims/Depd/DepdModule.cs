using TsClr.Runtime.CilBinding;

namespace TsClr.Extensions.PackageShims.Depd;

/// <summary>
/// Built-in compatible implementation of 'depd' npm package.
/// Creates deprecation notice functions.
///   var deprecate = require('depd')('my-module');
///   deprecate('old API');
/// </summary>
[JSExport(Module = "depd")]
public static class DepdModule
{
    [JSExport("default")]
    public static JSValue CreateDeprecation(JSValue[] args)
    {
        var namespace_ = args.Length > 0 ? args[0].ToStringJS() : "";

        // Return a deprecation function that emits warnings
        var fn = new JSNativeFunction((_, callArgs) =>
        {
            var msg = callArgs.Length > 0 ? callArgs[0].ToStringJS() : "";
            // Silent in AOT mode — could emit to stderr if desired
            return JSValue.Undefined;
        }, "deprecate");

        // depd functions also have .function() and .property() methods
        fn.DefineMethod("function", (_, a) => JSValue.Undefined);
        fn.DefineMethod("property", (_, a) => JSValue.Undefined);

        return fn;
    }
}
