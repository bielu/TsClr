using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Extensions.PackageShims.SetPrototypeOf;

/// <summary>
/// Built-in compatible implementation of 'setprototypeof' npm package.
/// </summary>
[JSExport(Module = "setprototypeof")]
public static class SetPrototypeOfModule
{
    [JSExport("default")]
    public static JSValue SetPrototypeOf(JSValue[] args)
    {
        if (args.Length < 2) return args.Length > 0 ? args[0] : JSValue.Undefined;
        var obj = args[0];
        var proto = args[1];
        if (obj.IsObject && proto.IsObject)
            obj.AsObject().SetPrototype(proto);
        return obj;
    }
}
