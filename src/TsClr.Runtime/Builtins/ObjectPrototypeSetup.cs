using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Object.prototype methods (toString, valueOf, hasOwnProperty).
/// These operate on thisArg so they can't use [JSExport].
/// </summary>
public class ObjectPrototypeSetup : ICreatePrototype
{
    public static void Register(Realm realm)
    {
        realm.ObjectPrototype.DefineMethod("toString", ToString);
        realm.ObjectPrototype.DefineMethod("valueOf", ValueOf);
        realm.ObjectPrototype.DefineMethod("hasOwnProperty", HasOwnProperty, 1);
    }

    public static JSValue ToString(JSValue thisArg, JSValue[] _) => new JSString("[object Object]");
    public static JSValue ValueOf(JSValue thisArg, JSValue[] _) => thisArg;
    public static JSValue HasOwnProperty(JSValue thisArg, JSValue[] args)
    {
        if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
        {
            var key = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return JSValue.FromBool(obj.GetOwnPropertyDescriptor(key) != null);
        }
        return JSValue.False;
    }
}
