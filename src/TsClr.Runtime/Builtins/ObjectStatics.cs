using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Object constructor and its static methods (Object.keys, Object.values, etc.).
/// Spec reference: 08-standard-library.md
/// </summary>
public static class ObjectStatics
{
    public static JSObject Create()
    {
        var objectCtor = new JSFunction(
            callTarget: (_, args) =>
            {
                if (args.Length == 0 || args[0].IsNullOrUndefined)
                    return Environment.Realm.Current.CreateObject();
                if (args[0].Type == JSType.Object)
                    return args[0];
                // For primitives, wrap in object (simplified: just return as-is for now)
                return Environment.Realm.Current.CreateObject();
            },
            constructTarget: (args, _) =>
            {
                if (args.Length == 0 || args[0].IsNullOrUndefined)
                    return Environment.Realm.Current.CreateObject();
                if (args[0].Type == JSType.Object)
                    return args[0];
                return Environment.Realm.Current.CreateObject();
            },
            name: "Object",
            length: 1
        );

        // Object.keys(obj)
        objectCtor.DefineMethod("keys", (_, args) =>
        {
            var obj = args.Length > 0 ? args[0] : JSValue.Undefined;
            if (obj.Type != JSType.Object)
                throw new JSTypeError("Object.keys called on non-object");
            var jsObj = obj.AsObject();

            var realm = Environment.Realm.Current;
            var result = realm.CreateArray();
            foreach (var key in jsObj.OwnPropertyKeys())
            {
                var desc = jsObj.GetOwnPropertyDescriptor(key);
                if (desc != null && desc.Enumerable)
                    result.Push(JSValue.FromString(key));
            }
            return result;
        }, 1);

        // Object.values(obj)
        objectCtor.DefineMethod("values", (_, args) =>
        {
            var obj = args.Length > 0 ? args[0] : JSValue.Undefined;
            if (obj.Type != JSType.Object)
                throw new JSTypeError("Object.values called on non-object");
            var jsObj = obj.AsObject();

            var realm = Environment.Realm.Current;
            var result = realm.CreateArray();
            foreach (var entry in jsObj.OwnPropertyEntries())
            {
                if (entry.Value.Enumerable)
                    result.Push(entry.Value.Value ?? JSValue.Undefined);
            }
            return result;
        }, 1);

        // Object.entries(obj)
        objectCtor.DefineMethod("entries", (_, args) =>
        {
            var obj = args.Length > 0 ? args[0] : JSValue.Undefined;
            if (obj.Type != JSType.Object)
                throw new JSTypeError("Object.entries called on non-object");
            var jsObj = obj.AsObject();

            var realm = Environment.Realm.Current;
            var result = realm.CreateArray();
            foreach (var entry in jsObj.OwnPropertyEntries())
            {
                if (entry.Value.Enumerable)
                {
                    var pair = realm.CreateArray();
                    pair.Push(JSValue.FromString(entry.Key));
                    pair.Push(entry.Value.Value ?? JSValue.Undefined);
                    result.Push(pair);
                }
            }
            return result;
        }, 1);

        // Object.assign(target, ...sources)
        objectCtor.DefineMethod("assign", (_, args) =>
        {
            if (args.Length == 0)
                throw new JSTypeError("Cannot convert undefined or null to object");

            var target = args[0];
            if (target.Type != JSType.Object)
                throw new JSTypeError("Object.assign target is not an object");
            var targetObj = target.AsObject();

            for (int i = 1; i < args.Length; i++)
            {
                var source = args[i];
                if (source.IsNullOrUndefined) continue;

                if (source.Type == JSType.Object && source.AsObject() is JSObject srcObj)
                {
                    foreach (var entry in srcObj.OwnPropertyEntries())
                    {
                        if (entry.Value.Enumerable)
                        {
                            targetObj.Set(entry.Key,
                                entry.Value.Value ?? JSValue.Undefined);
                        }
                    }
                }
            }
            return targetObj;
        }, 2);

        // Object.freeze(obj)
        objectCtor.DefineMethod("freeze", (_, args) =>
        {
            var obj = args.Length > 0 ? args[0] : JSValue.Undefined;
            if (obj.Type != JSType.Object) return obj; // non-objects returned as-is
            var jsObj = obj.AsObject();

            jsObj.Extensible = false;
            foreach (var entry in jsObj.OwnPropertyEntries())
            {
                var desc = entry.Value;
                desc.Configurable = false;
                if (desc.IsDataDescriptor)
                    desc.Writable = false;
            }
            return jsObj;
        }, 1);

        // Object.is(value1, value2)
        objectCtor.DefineMethod("is", (_, args) =>
        {
            var x = args.Length > 0 ? args[0] : JSValue.Undefined;
            var y = args.Length > 1 ? args[1] : JSValue.Undefined;
            return JSValue.FromBool(SameValue(x, y));
        }, 2);

        // Object.create(proto, propertiesObject?)
        objectCtor.DefineMethod("create", (_, args) =>
        {
            var proto = args.Length > 0 ? args[0] : JSValue.Null;
            var obj = new JSObject();
            if (proto.IsNullOrUndefined)
                obj.Prototype = null;
            else if (proto.Type == JSType.Object && proto.AsObject() is JSObject protoObj)
                obj.Prototype = protoObj;
            else
                throw new JSTypeError("Object prototype may only be an Object or null");

            // Handle propertiesObject (second argument) like Object.defineProperties
            if (args.Length > 1 && args[1].Type == JSType.Object && args[1].AsObject() is JSObject propsObj)
            {
                foreach (var key in propsObj.OwnPropertyKeys())
                {
                    var descObj = propsObj.Get(key);
                    if (descObj.Type == JSType.Object && descObj.AsObject() is JSObject descJsObj)
                    {
                        var desc = ToPropertyDescriptor(descJsObj);
                        obj.DefineOwnProperty(key, desc);
                    }
                }
            }

            return obj;
        }, 2);

        // Object.getPrototypeOf(obj)
        objectCtor.DefineMethod("getPrototypeOf", (_, args) =>
        {
            if (args.Length == 0) throw new JSTypeError("Cannot convert undefined to object");
            var obj = args[0];
            if (obj.Type == JSType.Object && obj.AsObject() is JSObject jsObj)
                return jsObj.Prototype ?? JSValue.Null;
            return JSValue.Null;
        }, 1);

        // Object.setPrototypeOf(obj, proto)
        objectCtor.DefineMethod("setPrototypeOf", (_, args) =>
        {
            if (args.Length < 2) throw new JSTypeError("Object.setPrototypeOf requires two arguments");
            var obj = args[0];
            var proto = args[1];
            if (obj.Type != JSType.Object) return obj;
            var jsObj = obj.AsObject();
            if (proto.IsNullOrUndefined)
                jsObj.Prototype = null;
            else if (proto.Type == JSType.Object && proto.AsObject() is JSObject protoObj)
                jsObj.Prototype = protoObj;
            else
                throw new JSTypeError("Object prototype may only be an Object or null");
            return jsObj;
        }, 2);

        // Object.getOwnPropertyDescriptor(obj, prop)
        objectCtor.DefineMethod("getOwnPropertyDescriptor", (_, args) =>
        {
            if (args.Length < 2) return JSValue.Undefined;
            if (args[0].Type != JSType.Object) return JSValue.Undefined;
            var jsObj = args[0].AsObject();
            var key = args[1].ToStringJS();
            var desc = jsObj.GetOwnPropertyDescriptor(key);
            if (desc == null) return JSValue.Undefined;
            return FromPropertyDescriptor(desc);
        }, 2);

        // Object.getOwnPropertyNames(obj)
        objectCtor.DefineMethod("getOwnPropertyNames", (_, args) =>
        {
            if (args.Length == 0) throw new JSTypeError("Cannot convert undefined to object");
            var realm = Environment.Realm.Current;
            var result = realm.CreateArray();
            if (args[0].Type == JSType.Object && args[0].AsObject() is JSObject jsObj)
            {
                foreach (var key in jsObj.OwnPropertyKeys())
                {
                    // Exclude symbol keys
                    if (!key.StartsWith("@@sym:"))
                        result.Push(JSValue.FromString(key));
                }
            }
            return result;
        }, 1);

        // Object.getOwnPropertySymbols(obj)
        objectCtor.DefineMethod("getOwnPropertySymbols", (_, args) =>
        {
            var realm = Environment.Realm.Current;
            var result = realm.CreateArray();
            // Symbols are stored with @@sym: prefix — basic impl returns empty for now
            return result;
        }, 1);

        // Object.defineProperty(obj, prop, descriptor)
        objectCtor.DefineMethod("defineProperty", (_, args) =>
        {
            if (args.Length < 3) throw new JSTypeError("Object.defineProperty requires three arguments");
            if (args[0].Type != JSType.Object)
                throw new JSTypeError("Object.defineProperty called on non-object");
            var target = args[0].AsObject();
            var key = args[1].ToStringJS();
            if (args[2].Type != JSType.Object)
                throw new JSTypeError("Property description must be an object");
            var descObj = args[2].AsObject();
            var desc = ToPropertyDescriptor(descObj);
            target.DefineOwnProperty(key, desc);
            return JSValue.FromObject(target);
        }, 3);

        // Object.defineProperties(obj, props)
        objectCtor.DefineMethod("defineProperties", (_, args) =>
        {
            if (args.Length < 2) throw new JSTypeError("Object.defineProperties requires two arguments");
            if (args[0].Type != JSType.Object)
                throw new JSTypeError("Object.defineProperties called on non-object");
            var target = args[0].AsObject();
            if (args[1].Type != JSType.Object)
                throw new JSTypeError("Property descriptions must be an object");
            var propsObj = args[1].AsObject();
            foreach (var key in propsObj.OwnPropertyKeys())
            {
                var descVal = propsObj.Get(key);
                if (descVal.Type == JSType.Object && descVal.AsObject() is JSObject descObj)
                {
                    var desc = ToPropertyDescriptor(descObj);
                    target.DefineOwnProperty(key, desc);
                }
            }
            return JSValue.FromObject(target);
        }, 2);

        // Object.preventExtensions(obj)
        objectCtor.DefineMethod("preventExtensions", (_, args) =>
        {
            if (args.Length == 0) return JSValue.Undefined;
            if (args[0].Type == JSType.Object && args[0].AsObject() is JSObject jsObj) jsObj.Extensible = false;
            return args[0];
        }, 1);

        // Object.isExtensible(obj)
        objectCtor.DefineMethod("isExtensible", (_, args) =>
        {
            if (args.Length == 0) return JSValue.False;
            if (args[0].Type == JSType.Object && args[0].AsObject() is JSObject jsObj) return JSValue.FromBool(jsObj.Extensible);
            return JSValue.False;
        }, 1);

        // Object.isFrozen(obj)
        objectCtor.DefineMethod("isFrozen", (_, args) =>
        {
            if (args.Length == 0) return JSValue.True;
            if (args[0].Type != JSType.Object) return JSValue.True;
            var jsObj = args[0].AsObject();
            if (jsObj.Extensible) return JSValue.False;
            foreach (var entry in jsObj.OwnPropertyEntries())
            {
                if (entry.Value.Configurable) return JSValue.False;
                if (entry.Value.IsDataDescriptor && entry.Value.Writable) return JSValue.False;
            }
            return JSValue.True;
        }, 1);

        // Object.isSealed(obj)
        objectCtor.DefineMethod("isSealed", (_, args) =>
        {
            if (args.Length == 0) return JSValue.True;
            if (args[0].Type != JSType.Object) return JSValue.True;
            var jsObj = args[0].AsObject();
            if (jsObj.Extensible) return JSValue.False;
            foreach (var entry in jsObj.OwnPropertyEntries())
            {
                if (entry.Value.Configurable) return JSValue.False;
            }
            return JSValue.True;
        }, 1);

        // Object.seal(obj)
        objectCtor.DefineMethod("seal", (_, args) =>
        {
            if (args.Length == 0) return JSValue.Undefined;
            if (args[0].Type != JSType.Object) return args[0];
            var jsObj = args[0].AsObject();
            jsObj.Extensible = false;
            foreach (var entry in jsObj.OwnPropertyEntries())
                entry.Value.Configurable = false;
            return JSValue.FromObject(jsObj);
        }, 1);

        // Object.fromEntries(iterable)
        objectCtor.DefineMethod("fromEntries", (_, args) =>
        {
            if (args.Length == 0) throw new JSTypeError("Object.fromEntries requires an iterable");
            var realm = Environment.Realm.Current;
            var obj = realm.CreateObject();
            if (args[0].Type == JSType.Object && args[0].AsObject() is JSArray arr)
            {
                for (int i = 0; i < arr.ArrayLength; i++)
                {
                    var entry = arr.GetIndex(i);
                    if (entry.Type == JSType.Object && entry.AsObject() is JSArray pair && pair.ArrayLength >= 2)
                    {
                        var key = pair.GetIndex(0).ToStringJS();
                        obj.Set(key, pair.GetIndex(1));
                    }
                }
            }
            return obj;
        }, 1);

        // Object.hasOwn(obj, prop) — ES2022
        objectCtor.DefineMethod("hasOwn", (_, args) =>
        {
            if (args.Length < 2) return JSValue.False;
            if (args[0].Type != JSType.Object) return JSValue.False;
            var jsObj = args[0].AsObject();
            var key = args[1].ToStringJS();
            return JSValue.FromBool(jsObj.GetOwnPropertyDescriptor(key) != null);
        }, 2);

        // Object.groupBy(iterable, keyFn) — ES2024
        objectCtor.DefineMethod("groupBy", (_, args) =>
        {
            var realm = Environment.Realm.Current;
            var iterable = args.Length > 0 ? args[0] : JSValue.Undefined;
            var keyFn = args.Length > 1 ? args[1] : JSValue.Undefined;
            var result = realm.CreateObject();

            if (iterable.Type == JSType.Object && iterable.AsObject() is JSArray arr)
            {
                for (int i = 0; i < arr.ArrayLength; i++)
                {
                    var elem = arr.GetIndex(i);
                    var key = keyFn.Call(JSValue.Undefined, [elem, JSValue.FromDouble(i)]).ToStringJS();
                    var group = result.Get(key);
                    if (group.IsNullOrUndefined)
                    {
                        group = JSValue.FromObject(realm.CreateArray());
                        result.Set(key, group);
                    }
                    ((JSArray)group.AsObject()).Push(elem);
                }
            }
            return result;
        }, 2);

        // Object.prototype — set it on the constructor
        objectCtor.Set("prototype", Environment.Realm.Current.ObjectPrototype);

        return objectCtor;
    }

    /// <summary>
    /// Convert a JS object describing a property descriptor into a PropertyDescriptor.
    /// </summary>
    private static PropertyDescriptor ToPropertyDescriptor(JSObject obj)
    {
        var desc = new PropertyDescriptor();

        var valueVal = obj.Get("value");
        if (valueVal.Type != JSType.Undefined || obj.Has("value"))
            desc.Value = valueVal;

        var writableVal = obj.Get("writable");
        if (writableVal.Type != JSType.Undefined || obj.Has("writable"))
            desc.Writable = writableVal.ToBoolean();
        else
            desc.Writable = false;

        var enumerableVal = obj.Get("enumerable");
        if (enumerableVal.Type != JSType.Undefined || obj.Has("enumerable"))
            desc.Enumerable = enumerableVal.ToBoolean();
        else
            desc.Enumerable = false;

        var configurableVal = obj.Get("configurable");
        if (configurableVal.Type != JSType.Undefined || obj.Has("configurable"))
            desc.Configurable = configurableVal.ToBoolean();
        else
            desc.Configurable = false;

        var getVal = obj.Get("get");
        if (getVal.Type == JSType.Object && getVal.AsObject() is JSFunction getter)
            desc.Getter = getter;

        var setVal = obj.Get("set");
        if (setVal.Type == JSType.Object && setVal.AsObject() is JSFunction setter)
            desc.Setter = setter;

        return desc;
    }

    /// <summary>
    /// Convert a PropertyDescriptor to a JS object representation.
    /// </summary>
    private static JSObject FromPropertyDescriptor(PropertyDescriptor desc)
    {
        var realm = Environment.Realm.Current;
        var obj = realm.CreateObject();
        if (desc.IsAccessorDescriptor)
        {
            obj.Set("get", desc.Getter ?? (JSValue)JSValue.Undefined);
            obj.Set("set", desc.Setter ?? (JSValue)JSValue.Undefined);
        }
        else
        {
            obj.Set("value", desc.Value ?? JSValue.Undefined);
            obj.Set("writable", JSValue.FromBool(desc.Writable));
        }
        obj.Set("enumerable", JSValue.FromBool(desc.Enumerable));
        obj.Set("configurable", JSValue.FromBool(desc.Configurable));
        return obj;
    }

    /// <summary>
    /// ES SameValue algorithm (Object.is semantics).
    /// Differs from === in that NaN === NaN is true, and +0 !== -0.
    /// </summary>
    private static bool SameValue(JSValue x, JSValue y)
    {
        if (x.Type != y.Type) return false;

        if (x.Type == JSType.Number)
        {
            var nx = x.AsNumber();
            var ny = y.AsNumber();
            if (double.IsNaN(nx) && double.IsNaN(ny)) return true;
            if (nx == 0 && ny == 0)
            {
                // Distinguish +0 and -0
                return double.IsNegative(nx) == double.IsNegative(ny);
            }
            return nx == ny;
        }

        if (x.Type == JSType.String)
            return x.AsString() == y.AsString();

        if (x.Type == JSType.Boolean)
            return x.ToBoolean() == y.ToBoolean();

        // For null, undefined, objects: reference identity
        return x.Equals(y);
    }
}
