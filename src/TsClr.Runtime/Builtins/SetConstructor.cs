namespace TsClr.Runtime.Builtins;

public static class SetConstructor
{
    private static readonly Dictionary<int, HashSet<string>> _storages = new();

    public static void Install(Environment.Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("add", (thisArg, args) =>
        {
            var set = GetStorage(thisArg);
            var val = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            set.Add(val);
            thisArg.Set(new JSString("size"), new JSNumber(set.Count));
            return thisArg;
        }, 1);

        proto.DefineMethod("has", (thisArg, args) =>
        {
            var set = GetStorage(thisArg);
            var val = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return JSValue.FromBool(set.Contains(val));
        }, 1);

        proto.DefineMethod("delete", (thisArg, args) =>
        {
            var set = GetStorage(thisArg);
            var val = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            var had = set.Remove(val);
            thisArg.Set(new JSString("size"), new JSNumber(set.Count));
            return JSValue.FromBool(had);
        }, 1);

        proto.DefineMethod("clear", (thisArg, _) =>
        {
            GetStorage(thisArg).Clear();
            thisArg.Set(new JSString("size"), new JSNumber(0));
            return JSValue.Undefined;
        });

        proto.DefineMethod("forEach", (thisArg, args) =>
        {
            var set = GetStorage(thisArg);
            var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
            foreach (var val in set)
                callback.Call(JSValue.Undefined, [new JSString(val), new JSString(val), thisArg]);
            return JSValue.Undefined;
        }, 1);

        proto.DefineMethod("entries", (thisArg, _) =>
        {
            var set = GetStorage(thisArg);
            var items = set.ToList();
            return CreateIterator(realm, items, v =>
            {
                var pair = realm.CreateArray();
                pair.Push(new JSString(v));
                pair.Push(new JSString(v));
                return pair;
            });
        });

        proto.DefineMethod("keys", (thisArg, _) =>
        {
            var set = GetStorage(thisArg);
            var items = set.ToList();
            return CreateIterator(realm, items, v => new JSString(v));
        });

        proto.DefineMethod("values", (thisArg, _) =>
        {
            var set = GetStorage(thisArg);
            var items = set.ToList();
            return CreateIterator(realm, items, v => new JSString(v));
        });

        // ES2025 Set methods
        proto.DefineMethod("union", (thisArg, args) =>
        {
            var set = GetStorage(thisArg);
            var otherSet = GetStorage(args.Length > 0 ? args[0] : JSValue.Undefined);
            var result = CreateSet(realm, proto);
            var resultSet = GetStorage(result);
            foreach (var v in set) resultSet.Add(v);
            foreach (var v in otherSet) resultSet.Add(v);
            result.Set(new JSString("size"), new JSNumber(resultSet.Count));
            return result;
        }, 1);

        proto.DefineMethod("intersection", (thisArg, args) =>
        {
            var set = GetStorage(thisArg);
            var otherSet = GetStorage(args.Length > 0 ? args[0] : JSValue.Undefined);
            var result = CreateSet(realm, proto);
            var resultSet = GetStorage(result);
            foreach (var v in set)
                if (otherSet.Contains(v)) resultSet.Add(v);
            result.Set(new JSString("size"), new JSNumber(resultSet.Count));
            return result;
        }, 1);

        proto.DefineMethod("difference", (thisArg, args) =>
        {
            var set = GetStorage(thisArg);
            var otherSet = GetStorage(args.Length > 0 ? args[0] : JSValue.Undefined);
            var result = CreateSet(realm, proto);
            var resultSet = GetStorage(result);
            foreach (var v in set)
                if (!otherSet.Contains(v)) resultSet.Add(v);
            result.Set(new JSString("size"), new JSNumber(resultSet.Count));
            return result;
        }, 1);

        proto.DefineMethod("symmetricDifference", (thisArg, args) =>
        {
            var set = GetStorage(thisArg);
            var otherSet = GetStorage(args.Length > 0 ? args[0] : JSValue.Undefined);
            var result = CreateSet(realm, proto);
            var resultSet = GetStorage(result);
            foreach (var v in set)
                if (!otherSet.Contains(v)) resultSet.Add(v);
            foreach (var v in otherSet)
                if (!set.Contains(v)) resultSet.Add(v);
            result.Set(new JSString("size"), new JSNumber(resultSet.Count));
            return result;
        }, 1);

        proto.DefineMethod("isSubsetOf", (thisArg, args) =>
        {
            var set = GetStorage(thisArg);
            var otherSet = GetStorage(args.Length > 0 ? args[0] : JSValue.Undefined);
            foreach (var v in set)
                if (!otherSet.Contains(v)) return JSValue.False;
            return JSValue.True;
        }, 1);

        proto.DefineMethod("isSupersetOf", (thisArg, args) =>
        {
            var set = GetStorage(thisArg);
            var otherSet = GetStorage(args.Length > 0 ? args[0] : JSValue.Undefined);
            foreach (var v in otherSet)
                if (!set.Contains(v)) return JSValue.False;
            return JSValue.True;
        }, 1);

        proto.DefineMethod("isDisjointFrom", (thisArg, args) =>
        {
            var set = GetStorage(thisArg);
            var otherSet = GetStorage(args.Length > 0 ? args[0] : JSValue.Undefined);
            foreach (var v in set)
                if (otherSet.Contains(v)) return JSValue.False;
            return JSValue.True;
        }, 1);

        // Symbol.iterator -> values
        var iteratorKey = "@@sym:" + JSSymbol.Iterator.SymbolId;
        proto.DefineOwnProperty(iteratorKey, PropertyDescriptor.Data(
            new JSNativeFunction((thisArg, _) =>
            {
                var set = GetStorage(thisArg);
                var items = set.ToList();
                return CreateIterator(realm, items, v => new JSString(v));
            }), writable: true, enumerable: false, configurable: true));

        var ctor = new JSFunction(
            (_, args) => CreateSet(realm, proto),
            (args, _) => CreateSet(realm, proto),
            "Set", 0
        );
        ctor.Set(new JSString("prototype"), proto);
        realm.GlobalObject.Set(new JSString("Set"), ctor);
    }

    private static JSObject CreateSet(Environment.Realm realm, JSObject proto)
    {
        var obj = realm.CreateObject();
        obj.Prototype = proto;
        _storages[obj.GetHashCode()] = new HashSet<string>();
        obj.Set(new JSString("size"), new JSNumber(0));
        return obj;
    }

    private static HashSet<string> GetStorage(JSValue obj)
    {
        if (_storages.TryGetValue(obj.GetHashCode(), out var storage)) return storage;
        storage = new HashSet<string>();
        _storages[obj.GetHashCode()] = storage;
        return storage;
    }

    private static JSObject CreateIterator(Environment.Realm realm, List<string> items, Func<string, JSValue> transform)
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
