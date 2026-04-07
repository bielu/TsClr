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

    public static JSValue ToString(JSValue thisArg, JSValue[] _)
    {
        // ES §19.1.3.6 Object.prototype.toString()
        if (thisArg.Type == JSType.Undefined) return new JSString("[object Undefined]");
        if (thisArg.Type == JSType.Null) return new JSString("[object Null]");

        var tag = "Object";
        if (thisArg.Type == JSType.Boolean) tag = "Boolean";
        else if (thisArg.Type == JSType.Number) tag = "Number";
        else if (thisArg.Type == JSType.String) tag = "String";
        else if (thisArg.Type == JSType.Symbol) tag = "Symbol";
        else if (thisArg.Type == JSType.BigInt) tag = "BigInt";
        else if (thisArg.IsObject)
        {
            var obj = thisArg.AsObject();
            if (obj is JSArray) tag = "Array";
            else if (obj is JSFunction or JSNativeFunction) tag = "Function";
            else if (obj is JSRegExp) tag = "RegExp";
            else if (obj is Error) tag = "Error";

            // Check Symbol.toStringTag
            var toStringTag = obj.TsClrGet(JSValue.FromSymbol(JSSymbol.ToStringTag));
            if (toStringTag.Type == JSType.String) tag = toStringTag.AsString();
        }

        return new JSString($"[object {tag}]");
    }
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
