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
        realm.ObjectPrototype.DefineMethod("propertyIsEnumerable", PropertyIsEnumerable, 1);
        realm.ObjectPrototype.DefineMethod("isPrototypeOf", IsPrototypeOf, 1);
    }

    public static JSValue ToString(JSValue thisArg, JSValue[] _) => new JSString("[object Object]");
    public static JSValue ValueOf(JSValue thisArg, JSValue[] _) => thisArg;
    public static JSValue HasOwnProperty(JSValue thisArg, JSValue[] args)
    {
        if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
        {
            var key = args.Length > 0 ? JSObject.ToPropertyKey(args[0]) : "undefined";
            return JSValue.FromBool(obj.GetOwnPropertyDescriptor(key) != null);
        }
        return JSValue.False;
    }

    public static JSValue PropertyIsEnumerable(JSValue thisArg, JSValue[] args)
    {
        if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
        {
            var key = args.Length > 0 ? JSObject.ToPropertyKey(args[0]) : "undefined";
            var desc = obj.GetOwnPropertyDescriptor(key);
            return JSValue.FromBool(desc?.Enumerable == true);
        }
        return JSValue.False;
    }

    public static JSValue IsPrototypeOf(JSValue thisArg, JSValue[] args)
    {
        if (args.Length == 0 || !args[0].IsObject || !thisArg.IsObject) return JSValue.False;
        var target = args[0].AsObject();
        var proto = thisArg.AsObject();
        var current = target.Prototype;
        while (current != null)
        {
            if (ReferenceEquals(current, proto)) return JSValue.True;
            current = current.Prototype;
        }
        return JSValue.False;
    }
}
