using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Boolean constructor — Boolean(x) converts to boolean.
/// new Boolean(x) creates a Boolean wrapper object with [[PrimitiveValue]].
/// </summary>
public class BooleanConstructor : ICreatePrototype
{
    public static void Register(Environment.Realm realm)
    {
        var booleanCtor = new JSFunction(Call, (args, _) =>
        {
            var val = args.Length > 0 && args[0].ToBoolean();
            var obj = new JSObject();
            obj.SetInternalSlot("[[PrimitiveValue]]", (object)JSValue.FromBool(val));
            return JSValue.FromObject(obj);
        }, "Boolean", 1);
        realm.GlobalObject.TsClrSet("Boolean", booleanCtor);
    }

    private static JSValue Call(JSValue thisArg, JSValue[] args)
        => JSValue.FromBool(args.Length > 0 && args[0].ToBoolean());
}
