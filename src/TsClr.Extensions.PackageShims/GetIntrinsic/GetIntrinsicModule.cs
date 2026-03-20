using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Extensions.PackageShims.GetIntrinsic;

/// <summary>
/// Built-in compatible implementation of the 'get-intrinsic' npm package.
/// Returns JS built-in functions by their intrinsic name (e.g. "%String.prototype.indexOf%").
/// </summary>
[JSExport(Module = "get-intrinsic")]
public static class GetIntrinsicModule
{
    [JSExport("default")]
    public static JSValue GetIntrinsic(JSValue[] args)
    {
        var name = args.Length > 0 ? args[0].ToStringJS() : "";
        var allowMissing = args.Length > 1 && args[1].ToBoolean();

        // Strip % delimiters
        if (name.StartsWith("%") && name.EndsWith("%"))
            name = name[1..^1];

        var result = ResolveIntrinsic(name);
        if (result.IsNullOrUndefined && !allowMissing)
            throw new JSTypeError($"intrinsic {name} does not exist");
        return result;
    }

    private static JSValue ResolveIntrinsic(string name)
    {
        var realm = Realm.Current;
        var global = realm.GlobalObject;

        // Handle dotted paths like "String.prototype.indexOf"
        var parts = name.Split('.');
        JSValue current = JSValue.Undefined;

        // First part is a global constructor
        current = global.TsClrGet(parts[0]);
        if (current.IsNullOrUndefined) return JSValue.Undefined;

        // Walk the rest of the path
        for (int i = 1; i < parts.Length; i++)
        {
            if (current.IsNullOrUndefined) return JSValue.Undefined;
            current = current.TsClrGet(parts[i]);
        }

        return current;
    }
}
