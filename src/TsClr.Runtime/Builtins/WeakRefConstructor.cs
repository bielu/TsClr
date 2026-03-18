using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

public static class WeakRefConstructor
{
    public static void Install(Environment.Realm realm)
    {
        var proto = new JSObject
        {
            Prototype = realm.ObjectPrototype
        };

        proto.DefineMethod("deref", (thisArg, _) =>
        {
            if (thisArg.Type == JSType.Object && thisArg.AsObject() is JSObject obj)
            {
                var holder = obj.GetInternalSlot<WeakRefHolder>("$weakRefHolder");
                if (holder != null && holder.TryGetTarget(out var target))
                    return target;
            }
            return JSValue.Undefined;
        }, 0);

        Func<JSValue[], JSValue?, JSValue> construct = (args, _) =>
        {
            var target = args.Length > 0 ? args[0] : JSValue.Undefined;
            var obj = realm.CreateObject();
            obj.Prototype = proto;
            obj.SetInternalSlot("$weakRefHolder", new WeakRefHolder(target));
            return obj;
        };

        var ctor = new JSFunction(
            (thisArg, args) => throw new JSTypeError("WeakRef requires new"),
            construct,
            "WeakRef", 1);

        ctor.Set("prototype", proto);
        realm.GlobalObject.Set("WeakRef", ctor);
    }
}

/// <summary>
/// Internal holder for a weak reference to a JS object.
/// WeakRef targets must be objects (per spec), so we use WeakReference&lt;JSObject&gt;.
/// </summary>
internal class WeakRefHolder
{
    private readonly WeakReference<JSObject>? _ref;

    public WeakRefHolder(JSValue target)
    {
        if (target.Type == JSType.Object)
            _ref = new WeakReference<JSObject>(target.AsObject());
        else
            _ref = null;
    }

    public bool TryGetTarget(out JSValue target)
    {
        if (_ref != null && _ref.TryGetTarget(out var obj))
        {
            target = JSValue.FromObject(obj);
            return true;
        }
        target = JSValue.Undefined;
        return false;
    }
}
