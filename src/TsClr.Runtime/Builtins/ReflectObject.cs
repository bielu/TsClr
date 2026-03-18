using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Reflect object — static methods mirroring Proxy handler traps.
/// </summary>
public static class ReflectObject
{
    public static void Install(Environment.Realm realm)
    {
        var reflect = realm.CreateObject();

        reflect.DefineMethod("get", (_, args) =>
        {
            var target = args.Length > 0 ? args[0] : JSValue.Undefined;
            var key = args.Length > 1 ? args[1] : JSValue.Undefined;
            return target.Get(key);
        }, 2);

        reflect.DefineMethod("set", (_, args) =>
        {
            var target = args.Length > 0 ? args[0] : JSValue.Undefined;
            var key = args.Length > 1 ? args[1] : JSValue.Undefined;
            var value = args.Length > 2 ? args[2] : JSValue.Undefined;
            return JSValue.FromBool(target.Set(key, value));
        }, 3);

        reflect.DefineMethod("has", (_, args) =>
        {
            var target = args.Length > 0 ? args[0] : JSValue.Undefined;
            var key = args.Length > 1 ? args[1] : JSValue.Undefined;
            return JSValue.FromBool(target.Has(key));
        }, 2);

        reflect.DefineMethod("deleteProperty", (_, args) =>
        {
            var target = args.Length > 0 ? args[0] : JSValue.Undefined;
            var key = args.Length > 1 ? args[1] : JSValue.Undefined;
            return JSValue.FromBool(target.Delete(key));
        }, 2);

        reflect.DefineMethod("apply", (_, args) =>
        {
            var target = args.Length > 0 ? args[0] : JSValue.Undefined;
            var thisArg = args.Length > 1 ? args[1] : JSValue.Undefined;
            var argsList = args.Length > 2 && args[2].Type == JSType.Object && args[2].AsObject() is JSArray arr
                ? arr.Elements.ToArray() : [];
            return target.Call(thisArg, argsList);
        }, 3);

        reflect.DefineMethod("construct", (_, args) =>
        {
            var target = args.Length > 0 ? args[0] : JSValue.Undefined;
            var argsList = args.Length > 1 && args[1].Type == JSType.Object && args[1].AsObject() is JSArray arr
                ? arr.Elements.ToArray() : [];
            var newTarget = args.Length > 2 ? args[2] : target;
            return target.Construct(argsList, newTarget);
        }, 2);

        reflect.DefineMethod("ownKeys", (_, args) =>
        {
            if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject obj)
            {
                var result = realm.CreateArray();
                foreach (var key in obj.OwnPropertyKeys())
                    result.Push(new JSString(key));
                return result;
            }
            return realm.CreateArray();
        }, 1);

        reflect.DefineMethod("getPrototypeOf", (_, args) =>
        {
            if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject obj)
                return obj.Prototype ?? JSValue.Null;
            return JSValue.Null;
        }, 1);

        reflect.DefineMethod("setPrototypeOf", (_, args) =>
        {
            if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject obj)
            {
                obj.Prototype = args.Length > 1 && args[1].Type == JSType.Object ? args[1].AsObject() : null;
                return JSValue.True;
            }
            return JSValue.False;
        }, 2);

        reflect.DefineMethod("isExtensible", (_, args) =>
        {
            if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject obj)
                return JSValue.FromBool(obj.Extensible);
            return JSValue.False;
        }, 1);

        reflect.DefineMethod("preventExtensions", (_, args) =>
        {
            if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject obj)
                obj.Extensible = false;
            return JSValue.True;
        }, 1);

        reflect.DefineMethod("defineProperty", (_, args) =>
        {
            if (args.Length >= 3 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject obj)
            {
                var key = args[1].ToStringJS();
                // Basic descriptor conversion
                var desc = new PropertyDescriptor();
                if (args[2].Type == JSType.Object && args[2].AsObject() is JSObject descObj)
                {
                    var val = descObj.Get("value");
                    if (!val.IsNullOrUndefined) desc.Value = val;
                    var writable = descObj.Get("writable");
                    if (!writable.IsNullOrUndefined) desc.Writable = writable.ToBoolean();
                    var enumerable = descObj.Get("enumerable");
                    if (!enumerable.IsNullOrUndefined) desc.Enumerable = enumerable.ToBoolean();
                    var configurable = descObj.Get("configurable");
                    if (!configurable.IsNullOrUndefined) desc.Configurable = configurable.ToBoolean();
                }
                return JSValue.FromBool(obj.DefineOwnProperty(key, desc));
            }
            return JSValue.False;
        }, 3);

        reflect.DefineMethod("getOwnPropertyDescriptor", (_, args) =>
        {
            if (args.Length >= 2 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject obj)
            {
                var key = args[1].ToStringJS();
                var desc = obj.GetOwnPropertyDescriptor(key);
                if (desc == null) return JSValue.Undefined;
                var result = realm.CreateObject();
                result.Set("value", desc.Value ?? JSValue.Undefined);
                result.Set("writable", JSValue.FromBool(desc.Writable));
                result.Set("enumerable", JSValue.FromBool(desc.Enumerable));
                result.Set("configurable", JSValue.FromBool(desc.Configurable));
                return result;
            }
            return JSValue.Undefined;
        }, 2);

        realm.GlobalObject.Set("Reflect", reflect);
    }
}
