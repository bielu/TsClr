using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

public static class FinalizationRegistryConstructor
{
    public static void Install(Environment.Realm realm)
    {
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        // register(target, heldValue, unregisterToken?) — no-op storage, callback never fires
        proto.DefineMethod("register", (thisArg, args) =>
        {
            // Basic validation
            if (args.Length == 0) throw new JSTypeError("FinalizationRegistry.register requires a target");
            var target = args[0];
            if (target.Type != JSType.Object) throw new JSTypeError("target must be an object");
            // We simply do nothing — GC callback integration is future work
            return JSValue.Undefined;
        }, 2);

        proto.DefineMethod("unregister", (thisArg, args) =>
        {
            // No-op
            return JSValue.Undefined;
        }, 1);

        Func<JSValue[], JSValue?, JSValue> construct = (args, _) =>
        {
            if (args.Length == 0 || !args[0].IsCallable)
                throw new JSTypeError("FinalizationRegistry requires a callback function");
            var obj = realm.CreateObject();
            obj.Prototype = proto;
            // Store the callback in case future work needs it
            obj.DefineOwnProperty("$callback", PropertyDescriptor.Data(args[0], writable: false, enumerable: false, configurable: false));
            return obj;
        };

        var ctor = new JSFunction(
            (_, args) => throw new JSTypeError("Constructor FinalizationRegistry requires 'new'"),
            construct,
            "FinalizationRegistry", 1);

        ctor.Set("prototype", proto);
        realm.GlobalObject.Set("FinalizationRegistry", ctor);
    }
}
