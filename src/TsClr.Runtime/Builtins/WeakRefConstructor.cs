namespace TsClr.Runtime.Builtins;

public static class WeakRefConstructor
{
    public static void Install(Environment.Realm realm)
    {
        var proto = new JSObject();
        proto.Prototype = realm.ObjectPrototype;

        proto.DefineMethod("deref", (thisArg, _) =>
        {
            if (thisArg is JSObject obj)
            {
                var weakRef = obj.GetOwnPropertyDescriptor("$weakRef")?.Value;
                if (weakRef is WeakRefHolder holder)
                {
                    if (holder.TryGetTarget(out var target))
                        return target;
                }
            }
            return JSValue.Undefined;
        }, 0);

        Func<JSValue[], JSValue?, JSValue> construct = (args, _) =>
        {
            var target = args.Length > 0 ? args[0] : JSValue.Undefined;
            var obj = realm.CreateObject();
            obj.Prototype = proto;
            obj.DefineOwnProperty("$weakRef", PropertyDescriptor.Data(new WeakRefHolder(target), writable: false, enumerable: false, configurable: false));
            return obj;
        };

        var ctor = new JSFunction(
            (thisArg, args) => throw new JSTypeError("WeakRef requires new"),
            construct,
            "WeakRef", 1);

        ctor.Set(new JSString("prototype"), proto);
        realm.GlobalObject.Set(new JSString("WeakRef"), ctor);
    }
}

/// <summary>
/// Internal holder for a weak reference to a JSValue.
/// </summary>
internal class WeakRefHolder : JSValue
{
    private readonly WeakReference<JSValue> _ref;

    public WeakRefHolder(JSValue target)
    {
        _ref = new WeakReference<JSValue>(target);
    }

    public bool TryGetTarget(out JSValue target)
    {
        return _ref.TryGetTarget(out target!);
    }

    public override JSType Type => JSType.Object;
    public override bool ToBoolean() => true;
    public override double ToNumber() => double.NaN;
    public override string ToStringJS() => "[WeakRefHolder]";
}
