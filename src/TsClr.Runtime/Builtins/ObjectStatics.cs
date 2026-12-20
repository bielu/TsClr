using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// Object constructor and its static methods (Object.keys, Object.values, etc.).
/// Spec reference: 08-standard-library.md
/// </summary>
public class ObjectStatics : ICreatePrototype
{
    public static void Register(Environment.Realm realm)
    {
        realm.GlobalObject.TsClrSet("Object", Create());
    }

    private static JSFunction Create()
    {
        var objectCtor = new JSFunction(
            callTarget: CallTarget,
            constructTarget: ConstructTarget,
            name: "Object",
            length: 1
        );

        objectCtor.DefineMethod("keys", Keys, 1);
        objectCtor.DefineMethod("values", Values, 1);
        objectCtor.DefineMethod("entries", Entries, 1);
        objectCtor.DefineMethod("assign", Assign, 2);
        objectCtor.DefineMethod("freeze", Freeze, 1);
        objectCtor.DefineMethod("is", Is, 2);
        objectCtor.DefineMethod("create", ObjectCreate, 2);
        objectCtor.DefineMethod("getPrototypeOf", GetPrototypeOf, 1);
        objectCtor.DefineMethod("setPrototypeOf", SetPrototypeOf, 2);
        objectCtor.DefineMethod("getOwnPropertyDescriptor", GetOwnPropertyDescriptor, 2);
        objectCtor.DefineMethod("getOwnPropertyDescriptors", GetOwnPropertyDescriptors, 1);
        objectCtor.DefineMethod("getOwnPropertyNames", GetOwnPropertyNames, 1);
        objectCtor.DefineMethod("getOwnPropertySymbols", GetOwnPropertySymbols, 1);
        objectCtor.DefineMethod("defineProperty", DefineProperty, 3);
        objectCtor.DefineMethod("defineProperties", DefineProperties, 2);
        objectCtor.DefineMethod("preventExtensions", PreventExtensions, 1);
        objectCtor.DefineMethod("isExtensible", IsExtensible, 1);
        objectCtor.DefineMethod("isFrozen", IsFrozen, 1);
        objectCtor.DefineMethod("isSealed", IsSealed, 1);
        objectCtor.DefineMethod("seal", Seal, 1);
        objectCtor.DefineMethod("fromEntries", FromEntries, 1);
        objectCtor.DefineMethod("hasOwn", HasOwn, 2);
        objectCtor.DefineMethod("groupBy", GroupBy, 2);

        // Object.prototype — set it on the constructor
        var realm = Environment.Realm.Current;
        objectCtor.TsClrSet("prototype", realm.ObjectPrototype);

        // Object.prototype.constructor = Object (ES §20.1.2)
        realm.ObjectPrototype.DefineOwnProperty("constructor",
            PropertyDescriptor.Data(JSValue.FromObject(objectCtor), writable: true, enumerable: false, configurable: true));

        return objectCtor;
    }

    // === Call / Construct targets ===

    public static JSValue CallTarget(JSValue _, JSValue[] args)
    {
        if (args.Length == 0 || args[0].IsNullOrUndefined)
            return Environment.Realm.Current.CreateObject();
        if (args[0].Type == JSType.Object)
            return args[0];
        // For primitives, wrap in a wrapper object with [[PrimitiveValue]]
        var realm = Environment.Realm.Current;
        var wrapper = realm.CreateObject();
        wrapper.SetInternalSlot("[[PrimitiveValue]]", args[0]);
        return wrapper;
    }

    public static JSValue ConstructTarget(JSValue[] args, JSValue? _)
    {
        if (args.Length == 0 || args[0].IsNullOrUndefined)
            return Environment.Realm.Current.CreateObject();
        if (args[0].Type == JSType.Object)
            return args[0];
        return Environment.Realm.Current.CreateObject();
    }

    // === Static methods ===

    public static JSValue Keys(JSValue _, JSValue[] args)
    {
        var obj = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (!obj.IsObject)
            throw new JSTypeError("Object.keys called on non-object");
        var jsObj = obj.AsObject();

        var realm = Environment.Realm.Current;
        if (jsObj.InOrderOrNull is { } properties)
        {
            var keys = new JSArray(properties.Count) { Prototype = realm.ArrayPrototype };
            for (var i = 0; i < properties.Count; i++)
                if (properties.IsEnumerable(i) && properties.GetKeyByIndex(i) is var name && !JSSymbol.IsSymbolKey(name)) keys.Push(JSValue.FromString(name));
            return keys;
        }
        var result = realm.CreateArray();
        foreach (var key in jsObj.OwnPropertyKeys())
        {
            if (JSSymbol.IsSymbolKey(key)) continue; // Symbol keys not included in Object.keys
            var desc = jsObj.GetOwnPropertyDescriptor(key);
            if (desc is { Enumerable: true })
                result.Push(JSValue.FromString(key));
        }
        return result;
    }

    /// <summary>The value of an own property as [[Get]] gives it: an accessor is called, not read as the empty value it stores</summary>
    private static JSValue ValueOf(JSObject owner, KeyValuePair<string, PropertyDescriptor> entry)
        => entry.Value.IsAccessorDescriptor ? owner.TsClrGet(entry.Key) : entry.Value.Value ?? JSValue.Undefined;

    public static JSValue Values(JSValue _, JSValue[] args)
    {
        var obj = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (!obj.IsObject)
            throw new JSTypeError("Object.values called on non-object");
        var jsObj = obj.AsObject();

        var realm = Environment.Realm.Current;
        var result = realm.CreateArray();
        foreach (var entry in jsObj.OwnPropertyEntries())
        {
            if (JSSymbol.IsSymbolKey(entry.Key)) continue;
            if (entry.Value.Enumerable)
                result.Push(ValueOf(jsObj, entry));
        }
        return result;
    }

    public static JSValue Entries(JSValue _, JSValue[] args)
    {
        var obj = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (!obj.IsObject)
            throw new JSTypeError("Object.entries called on non-object");
        var jsObj = obj.AsObject();

        var realm = Environment.Realm.Current;
        if (jsObj.InOrderOrNull is { } properties)
        {
            var pairs = new JSArray(properties.Count) { Prototype = realm.ArrayPrototype };
            for (var i = 0; i < properties.Count; i++)
            {
                var name = properties.GetKeyByIndex(i);
                if (!properties.IsEnumerable(i) || JSSymbol.IsSymbolKey(name)) continue;
                var stored = properties.StoredAt(i);
                var pair = new JSArray(2) { Prototype = realm.ArrayPrototype };
                pair.Push(JSValue.FromString(name));
                pair.Push(stored.IsDescriptor ? stored.AsDescriptor().Read(obj) : stored);
                pairs.Push(pair);
            }
            return pairs;
        }
        var result = realm.CreateArray();
        foreach (var entry in jsObj.OwnPropertyEntries())
        {
            if (JSSymbol.IsSymbolKey(entry.Key)) continue;
            if (entry.Value.Enumerable)
            {
                var pair = new JSArray(2) { Prototype = realm.ArrayPrototype };
                pair.Push(JSValue.FromString(entry.Key));
                pair.Push(ValueOf(jsObj, entry));
                result.Push(pair);
            }
        }
        return result;
    }

    public static JSValue Assign(JSValue _, JSValue[] args)
    {
        if (args.Length == 0)
            throw new JSTypeError("Cannot convert undefined or null to object");

        var target = args[0];
        if (!target.IsObject)
            throw new JSTypeError("Object.assign target is not an object");
        var targetObj = target.AsObject();

        for (var i = 1; i < args.Length; i++)
        {
            var source = args[i];
            if (source.IsNullOrUndefined) continue;

            if (source.Type == JSType.Object && source.AsObject() is JSObject srcObj)
            {
                if (srcObj.InOrderOrNull is { } properties)
                {
                    for (var at = 0; at < properties.Count; at++)
                    {
                        if (!properties.IsEnumerable(at)) continue;
                        var stored = properties.StoredAt(at);
                        targetObj.TsClrSet(properties.GetKeyByIndex(at), stored.IsDescriptor ? stored.AsDescriptor().Read(source) : stored);
                    }
                    continue;
                }
                foreach (var entry in srcObj.OwnPropertyEntries())
                {
                    if (entry.Value.Enumerable)
                    {
                        targetObj.TsClrSet(entry.Key, ValueOf(srcObj, entry));
                    }
                }
            }
            else if (source.IsString)
            {
                var text = source.AsString();
                for (var at = 0; at < text.Length; at++) targetObj.TsClrSet(at.ToString(System.Globalization.CultureInfo.InvariantCulture), JSValue.FromString(text[at].ToString()));
            }
        }
        return targetObj;
    }

    public static JSValue Freeze(JSValue _, JSValue[] args)
    {
        var obj = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (!obj.IsObject) return obj; // non-objects returned as-is
        var jsObj = obj.AsObject();

        jsObj.Extensible = false;
        // An array keeps its elements apart from its other properties, and reports them as frozen once this is set
        if (jsObj is JSArray array) array.ElementsFrozen = true;
        foreach (var entry in jsObj.OwnPropertyEntries())
        {
            var desc = entry.Value;
            desc.Configurable = false;
            if (desc.IsDataDescriptor)
                desc.Writable = false;
        }
        return jsObj;
    }

    public static JSValue Is(JSValue _, JSValue[] args)
    {
        var x = args.Length > 0 ? args[0] : JSValue.Undefined;
        var y = args.Length > 1 ? args[1] : JSValue.Undefined;
        return JSValue.FromBool(SameValue(x, y));
    }

    public static JSValue ObjectCreate(JSValue _, JSValue[] args)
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
                var descObj = propsObj.TsClrGet(key);
                if (descObj.Type == JSType.Object && descObj.AsObject() is JSObject descJsObj)
                {
                    var desc = ToPropertyDescriptor(descJsObj);
                    obj.DefineOwnProperty(key, desc);
                }
            }
        }

        return obj;
    }

    public static JSValue GetPrototypeOf(JSValue _, JSValue[] args)
    {
        if (args.Length == 0) throw new JSTypeError("Cannot convert undefined to object");
        var obj = args[0];
        if (obj.Type == JSType.Object && obj.AsObject() is JSObject jsObj)
            return jsObj.Prototype ?? JSValue.Null;
        return JSValue.Null;
    }

    public static JSValue SetPrototypeOf(JSValue _, JSValue[] args)
    {
        if (args.Length < 2) throw new JSTypeError("Object.setPrototypeOf requires two arguments");
        var obj = args[0];
        var proto = args[1];
        if (!obj.IsObject) return obj;
        var jsObj = obj.AsObject();
        if (proto.IsNullOrUndefined)
            jsObj.Prototype = null;
        else if (proto.Type == JSType.Object && proto.AsObject() is JSObject protoObj)
            jsObj.Prototype = protoObj;
        else
            throw new JSTypeError("Object prototype may only be an Object or null");
        return jsObj;
    }

    public static JSValue GetOwnPropertyDescriptor(JSValue _, JSValue[] args)
    {
        if (args.Length < 2) return JSValue.Undefined;
        if (!args[0].IsObject) return JSValue.Undefined;
        var jsObj = args[0].AsObject();
        var key = args[1].Type == JSType.Symbol ? JSObject.ToPropertyKey(args[1]) : args[1].ToStringJS();
        var desc = jsObj.GetOwnPropertyDescriptor(key);
        if (desc == null) return JSValue.Undefined;
        return FromPropertyDescriptor(desc);
    }

    public static JSValue GetOwnPropertyDescriptors(JSValue _, JSValue[] args)
    {
        if (args.Length == 0) return JSValue.Undefined;
        if (!args[0].IsObject) return JSValue.Undefined;
        var jsObj = args[0].AsObject();
        var realm = Environment.Realm.Current;
        var result = realm.CreateObject();
        foreach (var key in jsObj.OwnPropertyKeys())
        {
            var desc = jsObj.GetOwnPropertyDescriptor(key);
            if (desc != null)
                result.TsClrSet(key, FromPropertyDescriptor(desc));
        }
        return result;
    }

    public static JSValue GetOwnPropertyNames(JSValue _, JSValue[] args)
    {
        if (args.Length == 0) throw new JSTypeError("Cannot convert undefined to object");
        var realm = Environment.Realm.Current;
        var result = realm.CreateArray();
        if (args[0].Type == JSType.Object && args[0].AsObject() is JSObject jsObj)
        {
            foreach (var key in jsObj.OwnPropertyKeys())
            {
                // Exclude symbol keys
                if (!JSSymbol.IsSymbolKey(key))
                    result.Push(JSValue.FromString(key));
            }
        }
        return result;
    }

    public static JSValue GetOwnPropertySymbols(JSValue _, JSValue[] args)
    {
        var realm = Environment.Realm.Current;
        var result = realm.CreateArray();
        if (args.Length > 0 && args[0].Type == JSType.Object && args[0].AsObject() is JSObject jsObj)
        {
            foreach (var key in jsObj.OwnPropertyKeys())
            {
                if (JSSymbol.IsSymbolKey(key))
                {
                    // Convert back to Symbol JSValue
                    var idStr = key.Substring(6);
                    if (long.TryParse(idStr, out var id))
                    {
                        var sym = JSSymbol.GetById(id);
                        if (sym != null) result.Push(JSValue.FromSymbol(sym));
                    }
                }
            }
        }
        return result;
    }

    public static JSValue DefineProperty(JSValue _, JSValue[] args)
    {
        if (args.Length < 3) throw new JSTypeError("Object.defineProperty requires three arguments");
        if (!args[0].IsObject)
            throw new JSTypeError("Object.defineProperty called on non-object");
        var target = args[0].AsObject();
        // Handle Symbol keys — use the internal @@sym:N format
        var key = args[1].Type == JSType.Symbol
            ? JSObject.ToPropertyKey(args[1])
            : args[1].ToStringJS();
        if (!args[2].IsObject)
            throw new JSTypeError("Property description must be an object");
        var descObj = args[2].AsObject();
        var desc = ToPropertyDescriptor(descObj);
        if (!target.DefineOwnProperty(key, desc))
            throw new JSTypeError($"Cannot redefine property: {args[1].ToStringJS()}");
        return JSValue.FromObject(target);
    }

    public static JSValue DefineProperties(JSValue _, JSValue[] args)
    {
        if (args.Length < 2) throw new JSTypeError("Object.defineProperties requires two arguments");
        if (!args[0].IsObject)
            throw new JSTypeError("Object.defineProperties called on non-object");
        var target = args[0].AsObject();
        if (!args[1].IsObject)
            throw new JSTypeError("Property descriptions must be an object");
        var propsObj = args[1].AsObject();
        foreach (var key in propsObj.OwnPropertyKeys())
        {
            var descVal = propsObj.TsClrGet(key);
            if (descVal.Type == JSType.Object && descVal.AsObject() is JSObject descObj)
            {
                var desc = ToPropertyDescriptor(descObj);
                target.DefineOwnProperty(key, desc);
            }
        }
        return JSValue.FromObject(target);
    }

    public static JSValue PreventExtensions(JSValue _, JSValue[] args)
    {
        if (args.Length == 0) return JSValue.Undefined;
        if (args[0].Type == JSType.Object && args[0].AsObject() is JSObject jsObj) jsObj.Extensible = false;
        return args[0];
    }

    public static JSValue IsExtensible(JSValue _, JSValue[] args)
    {
        if (args.Length == 0) return JSValue.False;
        if (args[0].Type == JSType.Object && args[0].AsObject() is JSObject jsObj) return JSValue.FromBool(jsObj.Extensible);
        return JSValue.False;
    }

    public static JSValue IsFrozen(JSValue _, JSValue[] args)
    {
        if (args.Length == 0) return JSValue.True;
        if (!args[0].IsObject) return JSValue.True;
        var jsObj = args[0].AsObject();
        if (jsObj.Extensible) return JSValue.False;
        foreach (var entry in jsObj.OwnPropertyEntries())
        {
            if (entry.Value.Configurable) return JSValue.False;
            if (entry.Value is { IsDataDescriptor: true, Writable: true }) return JSValue.False;
        }
        return JSValue.True;
    }

    public static JSValue IsSealed(JSValue _, JSValue[] args)
    {
        if (args.Length == 0) return JSValue.True;
        if (!args[0].IsObject) return JSValue.True;
        var jsObj = args[0].AsObject();
        if (jsObj.Extensible) return JSValue.False;
        foreach (var entry in jsObj.OwnPropertyEntries())
        {
            if (entry.Value.Configurable) return JSValue.False;
        }
        return JSValue.True;
    }

    public static JSValue Seal(JSValue _, JSValue[] args)
    {
        if (args.Length == 0) return JSValue.Undefined;
        if (!args[0].IsObject) return args[0];
        var jsObj = args[0].AsObject();
        jsObj.Extensible = false;
        foreach (var entry in jsObj.OwnPropertyEntries())
            entry.Value.Configurable = false;
        return JSValue.FromObject(jsObj);
    }

    public static JSValue FromEntries(JSValue _, JSValue[] args)
    {
        if (args.Length == 0) throw new JSTypeError("Object.fromEntries requires an iterable");
        var realm = Environment.Realm.Current;
        var obj = realm.CreateObject();
        foreach (var entry in Operations.JSRuntime.Iterate(args[0]))
        {
            if (!entry.IsObject) throw new JSTypeError($"Iterator value {entry.ToStringJS()} is not an entry object");
            obj.TsClrSet(entry.TsClrGet("0"), entry.TsClrGet("1"));
        }
        return obj;
    }

    public static JSValue HasOwn(JSValue _, JSValue[] args)
    {
        if (args.Length < 2) return JSValue.False;
        if (!args[0].IsObject) return JSValue.False;
        var jsObj = args[0].AsObject();
        var key = args[1].ToStringJS();
        return JSValue.FromBool(jsObj.GetOwnPropertyDescriptor(key) != null);
    }

    public static JSValue GroupBy(JSValue _, JSValue[] args)
    {
        var realm = Environment.Realm.Current;
        var iterable = args.Length > 0 ? args[0] : JSValue.Undefined;
        var keyFn = args.Length > 1 ? args[1] : JSValue.Undefined;
        var result = realm.CreateObject();

        if (iterable.AsArray() is { } arr)
        {
            for (var i = 0; i < arr.ArrayLength; i++)
            {
                var elem = arr.GetIndex(i);
                var key = keyFn.Call(JSValue.Undefined, [elem, JSValue.FromDouble(i)]).ToStringJS();
                var group = result.TsClrGet(key);
                if (group.IsNullOrUndefined)
                {
                    group = JSValue.FromObject(realm.CreateArray());
                    result.TsClrSet(key, group);
                }
                ((JSArray)group.AsObject()).Push(elem);
            }
        }
        return result;
    }

    // === Private helpers ===

    /// <summary>
    /// Convert a JS object describing a property descriptor into a PropertyDescriptor.
    /// </summary>
    private static PropertyDescriptor ToPropertyDescriptor(JSObject obj)
    {
        var desc = new PropertyDescriptor();

        var valueVal = obj.TsClrGet("value");
        if (valueVal.Type != JSType.Undefined || obj.TsClrHas("value"))
            desc.Value = valueVal;

        var hasWritable = obj.TsClrHas("writable");
        if (hasWritable)
            desc.Writable = obj.TsClrGet("writable").ToBoolean();
        desc.HasWritable = hasWritable;

        var hasEnumerable = obj.TsClrHas("enumerable");
        if (hasEnumerable)
            desc.Enumerable = obj.TsClrGet("enumerable").ToBoolean();
        desc.HasEnumerable = hasEnumerable;

        var hasConfigurable = obj.TsClrHas("configurable");
        if (hasConfigurable)
            desc.Configurable = obj.TsClrGet("configurable").ToBoolean();
        desc.HasConfigurable = hasConfigurable;

        var getVal = obj.TsClrGet("get");
        if (getVal.AsFunction() is { } getter)
            desc.Getter = getter;

        var setVal = obj.TsClrGet("set");
        if (setVal.AsFunction() is { } setter)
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
            obj.TsClrSet("get", desc.Getter ?? (JSValue)JSValue.Undefined);
            obj.TsClrSet("set", desc.Setter ?? (JSValue)JSValue.Undefined);
        }
        else
        {
            obj.TsClrSet("value", desc.Value ?? JSValue.Undefined);
            obj.TsClrSet("writable", JSValue.FromBool(desc.Writable));
        }
        obj.TsClrSet("enumerable", JSValue.FromBool(desc.Enumerable));
        obj.TsClrSet("configurable", JSValue.FromBool(desc.Configurable));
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
