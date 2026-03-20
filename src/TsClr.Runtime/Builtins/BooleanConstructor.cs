using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Boolean constructor — Boolean(x) converts to boolean.
/// </summary>
public class BooleanConstructor : ICreatePrototype
{
    public static void Register(Environment.Realm realm)
    {
        var booleanCtor = new JSFunction(Call, "Boolean", 1);
        realm.GlobalObject.TsClrSet("Boolean", booleanCtor);
    }

    private static JSValue Call(JSValue thisArg, JSValue[] args)
        => JSValue.FromBool(args.Length > 0 && args[0].ToBoolean());
}
