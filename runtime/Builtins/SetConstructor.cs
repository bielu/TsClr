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
}
