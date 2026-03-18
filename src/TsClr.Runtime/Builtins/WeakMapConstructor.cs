using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

public static class WeakMapConstructor
{
    private const string SlotName = "[[WeakMapData]]";

    public static void Install(Environment.Realm realm)
    {
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        proto.DefineMethod("get", (thisArg, args) =>
        {
            var store = GetStorage(thisArg);
            if (args.Length == 0) return JSValue.Undefined;
            var key = args[0];
            if (key.Type != JSType.Object) return JSValue.Undefined;
            var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(key);
            return store.TryGetValue(id, out var val) ? val : JSValue.Undefined;
        }, 1);

        proto.DefineMethod("set", (thisArg, args) =>
        {
            var store = GetStorage(thisArg);
            if (args.Length == 0) throw new JSTypeError("Invalid value used as weak map key");
            var key = args[0];
            if (key.Type != JSType.Object) throw new JSTypeError("Invalid value used as weak map key");
            var value = args.Length > 1 ? args[1] : JSValue.Undefined;
            var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(key);
            store[id] = value;
            return thisArg;
        }, 2);

        proto.DefineMethod("has", (thisArg, args) =>
        {
            var store = GetStorage(thisArg);
            if (args.Length == 0) return JSValue.False;
            var key = args[0];
            if (key.Type != JSType.Object) return JSValue.False;
            var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(key);
            return JSValue.FromBool(store.ContainsKey(id));
        }, 1);

        proto.DefineMethod("delete", (thisArg, args) =>
        {
            var store = GetStorage(thisArg);
            if (args.Length == 0) return JSValue.False;
            var key = args[0];
            if (key.Type != JSType.Object) return JSValue.False;
            var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(key);
            return JSValue.FromBool(store.Remove(id));
        }, 1);

        Func<JSValue[], JSValue?, JSValue> construct = (args, _) =>
        {
            var obj = realm.CreateObject();
            obj.Prototype = proto;
            obj.SetInternalSlot(SlotName, new Dictionary<int, JSValue>());
            return obj;
        };

        var ctor = new JSFunction(
            (_, args) => throw new JSTypeError("Constructor WeakMap requires 'new'"),
            construct,
            "WeakMap", 0);

        ctor.Set("prototype", proto);
        realm.GlobalObject.Set("WeakMap", ctor);
    }

    private static Dictionary<int, JSValue> GetStorage(JSValue obj)
    {
        if (obj.Type == JSType.Object && obj.AsObject() is JSObject jsObj)
        {
            var storage = jsObj.GetInternalSlot<Dictionary<int, JSValue>>(SlotName);
            if (storage != null) return storage;
            var newStorage = new Dictionary<int, JSValue>();
            jsObj.SetInternalSlot(SlotName, newStorage);
            return newStorage;
        }
        return new Dictionary<int, JSValue>();
    }
}
