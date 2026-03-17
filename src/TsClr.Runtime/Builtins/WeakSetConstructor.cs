namespace TsClr.Runtime.Builtins;

public static class WeakSetConstructor
{
    private static readonly Dictionary<int, HashSet<int>> _storages = new();

    public static void Install(Environment.Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("add", (thisArg, args) =>
        {
            var store = GetStorage(thisArg);
            if (args.Length == 0) throw new JSTypeError("Invalid value used in weak set");
            var value = args[0];
            if (value is not JSObject) throw new JSTypeError("Invalid value used in weak set");
            var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(value);
            store.Add(id);
            return thisArg;
        }, 1);

        proto.DefineMethod("has", (thisArg, args) =>
        {
            var store = GetStorage(thisArg);
            if (args.Length == 0) return JSValue.False;
            var value = args[0];
            if (value is not JSObject) return JSValue.False;
            var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(value);
            return JSValue.FromBool(store.Contains(id));
        }, 1);

        proto.DefineMethod("delete", (thisArg, args) =>
        {
            var store = GetStorage(thisArg);
            if (args.Length == 0) return JSValue.False;
            var value = args[0];
            if (value is not JSObject) return JSValue.False;
            var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(value);
            return JSValue.FromBool(store.Remove(id));
        }, 1);

        Func<JSValue[], JSValue?, JSValue> construct = (args, _) =>
        {
            var obj = realm.CreateObject();
            obj.Prototype = proto;
            _storages[obj.GetHashCode()] = new HashSet<int>();
            return obj;
        };

        var ctor = new JSFunction(
            (_, args) => throw new JSTypeError("Constructor WeakSet requires 'new'"),
            construct,
            "WeakSet", 0);

        ctor.Set(new JSString("prototype"), proto);
        realm.GlobalObject.Set(new JSString("WeakSet"), ctor);
    }

    private static HashSet<int> GetStorage(JSValue obj)
    {
        if (_storages.TryGetValue(obj.GetHashCode(), out var storage))
            return storage;
        storage = new HashSet<int>();
        _storages[obj.GetHashCode()] = storage;
        return storage;
    }
}
