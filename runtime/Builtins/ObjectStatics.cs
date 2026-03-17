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
            if (obj is not JSObject jsObj)
                throw new JSTypeError("Object.keys called on non-object");

            var realm = Environment.Realm.Current;
            var result = realm.CreateArray();
            foreach (var key in jsObj.OwnPropertyKeys())
            {
                var desc = jsObj.GetOwnPropertyDescriptor(key);
                if (desc != null && desc.Enumerable)
                    result.Push(new JSString(key));
            }
            return result;
        }, 1);

        // Object.values(obj)
        objectCtor.DefineMethod("values", (_, args) =>
        {
            var obj = args.Length > 0 ? args[0] : JSValue.Undefined;
            if (obj is not JSObject jsObj)
                throw new JSTypeError("Object.values called on non-object");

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
            if (obj is not JSObject jsObj)
                throw new JSTypeError("Object.entries called on non-object");

            var realm = Environment.Realm.Current;
            var result = realm.CreateArray();
            foreach (var entry in jsObj.OwnPropertyEntries())
            {
                if (entry.Value.Enumerable)
                {
                    var pair = realm.CreateArray();
                    pair.Push(new JSString(entry.Key));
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
            if (target is not JSObject targetObj)
                throw new JSTypeError("Object.assign target is not an object");

            for (int i = 1; i < args.Length; i++)
            {
                var source = args[i];
                if (source.IsNullOrUndefined) continue;

                if (source is JSObject srcObj)
                {
                    foreach (var entry in srcObj.OwnPropertyEntries())
                    {
                        if (entry.Value.Enumerable)
                        {
                            targetObj.Set(new JSString(entry.Key),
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
            if (obj is not JSObject jsObj) return obj; // non-objects returned as-is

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

        return objectCtor;
    }

    /// <summary>
    /// ES SameValue algorithm (Object.is semantics).
    /// Differs from === in that NaN === NaN is true, and +0 !== -0.
    /// </summary>
    private static bool SameValue(JSValue x, JSValue y)
    {
        if (x.Type != y.Type) return false;

        if (x is JSNumber nx && y is JSNumber ny)
        {
            if (double.IsNaN(nx.Value) && double.IsNaN(ny.Value)) return true;
            if (nx.Value == 0 && ny.Value == 0)
            {
                // Distinguish +0 and -0
                return double.IsNegative(nx.Value) == double.IsNegative(ny.Value);
            }
            return nx.Value == ny.Value;
        }

        if (x is JSString sx && y is JSString sy)
            return sx.Value == sy.Value;

        if (x is JSBoolean bx && y is JSBoolean by)
            return bx.ToBoolean() == by.ToBoolean();

        // For null, undefined, objects: reference identity
        return ReferenceEquals(x, y);
    }
}
