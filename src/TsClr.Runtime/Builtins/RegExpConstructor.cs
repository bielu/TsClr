using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// RegExp constructor with RegExp.escape static method.
/// </summary>
public class RegExpConstructor : ICreatePrototype
{
    public static void Register(Environment.Realm realm)
    {
        var regExpCtor = new JSFunction(Call, Construct, "RegExp", 2);
        regExpCtor.DefineMethod("escape", Escape, 1);
        realm.GlobalObject.TsClrSet("RegExp", regExpCtor);
    }

    private static JSValue Call(JSValue thisArg, JSValue[] args)
    {
        var pattern = args.Length > 0 ? args[0].ToStringJS() : "";
        var flags = args.Length > 1 ? args[1].ToStringJS() : "";
        return new JSRegExp(pattern, flags);
    }

    private static JSValue Construct(JSValue[] args, JSValue? newTarget)
    {
        var pattern = args.Length > 0 ? args[0].ToStringJS() : "";
        var flags = args.Length > 1 ? args[1].ToStringJS() : "";
        return new JSRegExp(pattern, flags);
    }

    private static JSValue Escape(JSValue thisArg, JSValue[] args)
    {
        var str = args.Length > 0 ? args[0].ToStringJS() : "";
        return new JSString(System.Text.RegularExpressions.Regex.Escape(str));
    }
}
