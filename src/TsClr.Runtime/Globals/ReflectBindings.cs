using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Globals;

/// <summary>
/// Reflect object bindings — ES2015 meta-object operations.
/// All methods are static — pure operations on objects.
/// </summary>
[JSExport("Reflect")]
public static class ReflectBindings
{
    [JSExport("get")]
    public static JSValue Get(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        var key = args.Length > 1 ? args[1] : JSValue.Undefined;
        return target.Get(key);
    }

    [JSExport("set")]
    public static bool Set(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        var key = args.Length > 1 ? args[1] : JSValue.Undefined;
        var value = args.Length > 2 ? args[2] : JSValue.Undefined;
        return target.Set(key, value);
    }

    [JSExport("has")]
    public static bool Has(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        var key = args.Length > 1 ? args[1] : JSValue.Undefined;
        return target.Has(key);
    }

    [JSExport("deleteProperty")]
    public static bool DeleteProperty(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        var key = args.Length > 1 ? args[1] : JSValue.Undefined;
        return target.Delete(key);
    }

    [JSExport("apply")]
    public static JSValue Apply(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        var thisArg = args.Length > 1 ? args[1] : JSValue.Undefined;
        var argsList = args.Length > 2 && args[2].Type == JSType.Object && args[2].AsObject() is JSArray arr
            ? ToArgs(arr) : Array.Empty<JSValue>();
        return target.Call(thisArg, argsList);
    }

    [JSExport("construct")]
    public static JSValue Construct(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        var argsList = args.Length > 1 && args[1].Type == JSType.Object && args[1].AsObject() is JSArray arr
            ? ToArgs(arr) : Array.Empty<JSValue>();
        return target.Construct(argsList);
    }

    [JSExport("ownKeys")]
    public static JSValue OwnKeys(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (target.Type != JSType.Object) throw new JSTypeError("Reflect.ownKeys called on non-object");
        var obj = target.AsObject();
        var realm = Environment.Realm.Current;
        var result = realm.CreateArray();
        foreach (var key in obj.OwnPropertyKeys())
            result.Push(JSValue.FromString(key));
        return JSValue.FromObject(result);
    }

    [JSExport("getPrototypeOf")]
    public static JSValue GetPrototypeOf(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (target.Type != JSType.Object) throw new JSTypeError("Reflect.getPrototypeOf called on non-object");
        var proto = target.AsObject().Prototype;
        return proto != null ? JSValue.FromObject(proto) : JSValue.Null;
    }

    [JSExport("setPrototypeOf")]
    public static bool SetPrototypeOf(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        var proto = args.Length > 1 ? args[1] : JSValue.Null;
        if (target.Type != JSType.Object) throw new JSTypeError("Reflect.setPrototypeOf called on non-object");
        target.AsObject().Prototype = proto.Type == JSType.Object ? proto.AsObject() : null;
        return true;
    }

    [JSExport("isExtensible")]
    public static bool IsExtensible(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (target.Type != JSType.Object) throw new JSTypeError("Reflect.isExtensible called on non-object");
        return target.AsObject().Extensible;
    }

    [JSExport("preventExtensions")]
    public static bool PreventExtensions(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (target.Type != JSType.Object) throw new JSTypeError("Reflect.preventExtensions called on non-object");
        target.AsObject().Extensible = false;
        return true;
    }

    [JSExport("defineProperty")]
    public static bool DefineProperty(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        var key = args.Length > 1 ? args[1].ToStringJS() : "undefined";
        var desc = args.Length > 2 ? args[2] : JSValue.Undefined;
        if (target.Type != JSType.Object) throw new JSTypeError("Reflect.defineProperty called on non-object");

        var pd = new PropertyDescriptor();
        if (desc.Type == JSType.Object)
        {
            var descObj = desc.AsObject();
            var v = descObj.Get("value");
            if (!v.IsNullOrUndefined) pd.Value = v;
            var w = descObj.Get("writable");
            if (!w.IsNullOrUndefined) pd.Writable = w.ToBoolean();
            var e = descObj.Get("enumerable");
            if (!e.IsNullOrUndefined) pd.Enumerable = e.ToBoolean();
            var c = descObj.Get("configurable");
            if (!c.IsNullOrUndefined) pd.Configurable = c.ToBoolean();
            var g = descObj.Get("get");
            if (g.IsCallable && g.Type == JSType.Object && g.AsObject() is JSFunction getter) pd.Getter = getter;
            var s = descObj.Get("set");
            if (s.IsCallable && s.Type == JSType.Object && s.AsObject() is JSFunction setter) pd.Setter = setter;
        }

        return target.AsObject().DefineOwnProperty(key, pd);
    }

    [JSExport("getOwnPropertyDescriptor")]
    public static JSValue GetOwnPropertyDescriptor(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        var key = args.Length > 1 ? args[1].ToStringJS() : "undefined";
        if (target.Type != JSType.Object) throw new JSTypeError("Reflect.getOwnPropertyDescriptor called on non-object");

        var desc = target.AsObject().GetOwnPropertyDescriptor(key);
        if (desc == null) return JSValue.Undefined;

        var realm = Environment.Realm.Current;
        var result = realm.CreateObject();
        if (desc.Value.HasValue) result.Set("value", desc.Value.Value);
        result.Set("writable", desc.Writable);
        result.Set("enumerable", desc.Enumerable);
        result.Set("configurable", desc.Configurable);
        if (desc.Getter != null) result.Set("get", JSValue.FromObject(desc.Getter));
        if (desc.Setter != null) result.Set("set", JSValue.FromObject(desc.Setter));
        return JSValue.FromObject(result);
    }

    private static JSValue[] ToArgs(JSArray arr)
    {
        var result = new JSValue[arr.ArrayLength];
        for (int i = 0; i < arr.ArrayLength; i++)
            result[i] = arr.GetIndex(i);
        return result;
    }
}
