using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

public static class WeakSetConstructor
{
    private const string SlotName = "[[WeakSetData]]";

    public static void Install(Environment.Realm realm)
    {
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        proto.DefineMethod("add", (thisArg, args) =>
        {
            var store = GetStorage(thisArg);
            if (args.Length == 0) throw new JSTypeError("Invalid value used in weak set");
            var value = args[0];
            if (value.Type != JSType.Object) throw new JSTypeError("Invalid value used in weak set");
            var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(value);
            store.Add(id);
            return thisArg;
        }, 1);

        proto.DefineMethod("has", (thisArg, args) =>
        {
            var store = GetStorage(thisArg);
            if (args.Length == 0) return JSValue.False;
            var value = args[0];
            if (value.Type != JSType.Object) return JSValue.False;
            var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(value);
            return JSValue.FromBool(store.Contains(id));
        }, 1);

        proto.DefineMethod("delete", (thisArg, args) =>
        {
            var store = GetStorage(thisArg);
            if (args.Length == 0) return JSValue.False;
            var value = args[0];
            if (value.Type != JSType.Object) return JSValue.False;
            var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(value);
            return JSValue.FromBool(store.Remove(id));
        }, 1);

        Func<JSValue[], JSValue?, JSValue> construct = (args, _) =>
        {
            var obj = realm.CreateObject();
            obj.Prototype = proto;
            obj.SetInternalSlot(SlotName, new HashSet<int>());
            return obj;
        };

        var ctor = new JSFunction(
            (_, args) => throw new JSTypeError("Constructor WeakSet requires 'new'"),
            construct,
            "WeakSet", 0);

        ctor.Set("prototype", proto);
        realm.GlobalObject.Set("WeakSet", ctor);
    }

    private static HashSet<int> GetStorage(JSValue obj)
    {
        if (obj.Type == JSType.Object && obj.AsObject() is JSObject jsObj)
        {
            var storage = jsObj.GetInternalSlot<HashSet<int>>(SlotName);
            if (storage != null) return storage;
            var newStorage = new HashSet<int>();
            jsObj.SetInternalSlot(SlotName, newStorage);
            return newStorage;
        }
        return new HashSet<int>();
    }
}
