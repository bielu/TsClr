namespace TsClr.Runtime.Builtins;

public static class MapConstructor
{
    public static void Install(Environment.Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("get", (thisArg, args) =>
        {
            var map = GetStorage(thisArg);
            var key = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return map.TryGetValue(key, out var val) ? val : JSValue.Undefined;
        }, 1);

        proto.DefineMethod("set", (thisArg, args) =>
        {
            var map = GetStorage(thisArg);
            var key = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            var value = args.Length > 1 ? args[1] : JSValue.Undefined;
            map[key] = value;
            UpdateSize(thisArg, map.Count);
            return thisArg;
        }, 2);

        proto.DefineMethod("has", (thisArg, args) =>
        {
            var map = GetStorage(thisArg);
            var key = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return JSValue.FromBool(map.ContainsKey(key));
        }, 1);

        proto.DefineMethod("delete", (thisArg, args) =>
        {
            var map = GetStorage(thisArg);
            var key = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            var had = map.Remove(key);
            UpdateSize(thisArg, map.Count);
            return JSValue.FromBool(had);
        }, 1);

        proto.DefineMethod("clear", (thisArg, _) =>
        {
            GetStorage(thisArg).Clear();
            UpdateSize(thisArg, 0);
            return JSValue.Undefined;
        });

        proto.DefineMethod("forEach", (thisArg, args) =>
        {
            var map = GetStorage(thisArg);
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            foreach (var kv in map)
                callback.Call(JSValue.Undefined, [kv.Value, new JSString(kv.Key), thisArg]);
            return JSValue.Undefined;
        }, 1);

        proto.DefineMethod("entries", (thisArg, _) =>
        {
            var map = GetStorage(thisArg);
            var entries = map.ToList();
            return CreateIterator(realm, entries, kv =>
            {
                var pair = realm.CreateArray();
                pair.Push(new JSString(kv.Key));
                pair.Push(kv.Value);
                return pair;
            });
        });

        proto.DefineMethod("keys", (thisArg, _) =>
        {
            var map = GetStorage(thisArg);
            var entries = map.ToList();
            return CreateIterator(realm, entries, kv => new JSString(kv.Key));
        });

        proto.DefineMethod("values", (thisArg, _) =>
        {
            var map = GetStorage(thisArg);
            var entries = map.ToList();
            return CreateIterator(realm, entries, kv => kv.Value);
        });

        // Symbol.iterator -> entries
        var iteratorKey = "@@sym:" + JSSymbol.Iterator.SymbolId;
        proto.DefineOwnProperty(iteratorKey, PropertyDescriptor.Data(
            new JSNativeFunction((thisArg, _) =>
            {
                var map = GetStorage(thisArg);
                var entries = map.ToList();
                return CreateIterator(realm, entries, kv =>
                {
                    var pair = realm.CreateArray();
                    pair.Push(new JSString(kv.Key));
                    pair.Push(kv.Value);
                    return pair;
                });
            }), writable: true, enumerable: false, configurable: true));

        var ctor = new JSFunction(
            (_, args) => CreateMap(realm, proto),
            (args, _) => CreateMap(realm, proto),
            "Map", 0
        );
        // Map.groupBy(iterable, keyFn) — ES2024
        ctor.DefineMethod("groupBy", (_, args) =>
        {
            var iterable = args.Length > 0 ? args[0] : JSValue.Undefined;
            var keyFn = args.Length > 1 ? args[1] : JSValue.Undefined;
            var mapObj = CreateMap(realm, proto);
            var storage = GetStorage(mapObj);

            if (iterable is JSArray arr)
            {
                for (int i = 0; i < arr.ArrayLength; i++)
                {
                    var elem = arr.GetIndex(i);
                    var key = keyFn.Call(JSValue.Undefined, [elem, new JSNumber(i)]).ToStringJS();
                    if (!storage.TryGetValue(key, out var group))
                    {
                        group = realm.CreateArray();
                        storage[key] = group;
                    }
                    ((JSArray)group).Push(elem);
                }
            }
            UpdateSize(mapObj, storage.Count);
            return mapObj;
        }, 2);

        ctor.Set(new JSString("prototype"), proto);
        realm.GlobalObject.Set(new JSString("Map"), ctor);
    }

    private static JSObject CreateMap(Environment.Realm realm, JSObject proto)
    {
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        obj.Set(new JSString("$map_storage"), JSValue.Undefined); // Placeholder — actual storage via tag
        obj.DefineOwnProperty("$map_data", PropertyDescriptor.Data(
            new JSNativeFunction((_, __) => JSValue.Undefined), writable: true, enumerable: false));
        // Store actual map in a non-enumerable property
        var storage = new Dictionary<string, JSValue>();
        obj.DefineOwnProperty("$storage_ref", PropertyDescriptor.Data(JSValue.Undefined, enumerable: false));
        _storages[obj.GetHashCode()] = storage;
        obj.Set(new JSString("size"), new JSNumber(0));
        return obj;
    }

    // Use a side-channel for storage since we can't store C# Dictionary directly in JSValue
    private static readonly Dictionary<int, Dictionary<string, JSValue>> _storages = new();

    private static Dictionary<string, JSValue> GetStorage(JSValue obj)
    {
        if (_storages.TryGetValue(obj.GetHashCode(), out var storage))
            return storage;
        storage = new Dictionary<string, JSValue>();
        _storages[obj.GetHashCode()] = storage;
        return storage;
    }

    private static void UpdateSize(JSValue obj, int size)
    {
        obj.Set(new JSString("size"), new JSNumber(size));
    }

    private static JSObject CreateIterator<T>(Environment.Realm realm, List<T> items, Func<T, JSValue> transform)
    {
        var index = 0;
        var iter = realm.CreateObject();
        iter.DefineMethod("next", (_, __) =>
        {
            var result = realm.CreateObject();
            if (index < items.Count)
            {
                result.Set(new JSString("value"), transform(items[index]));
                result.Set(new JSString("done"), JSValue.False);
                index++;
            }
            else
            {
                result.Set(new JSString("value"), JSValue.Undefined);
                result.Set(new JSString("done"), JSValue.True);
            }
            return result;
        });
        return iter;
    }
}
