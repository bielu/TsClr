namespace TsClr.Runtime;

/// <summary>
/// JavaScript Proxy object — intercepts operations on a target via handler traps.
/// Spec reference: ES §28.2
/// </summary>
public class JSProxy(JSObject target, JSObject handler) : JSObject
{
    public JSObject Target { get; } = target;
    public JSObject Handler { get; } = handler;

    public override JSValue Get(JSValue propertyKey)
    {
        var trap = GetTrap("get");
        if (trap != null)
            return trap.Call(Handler, [Target, propertyKey, this]);
        return Target.Get(propertyKey);
    }

    public override JSValue Get(string propertyKey)
    {
        var trap = GetTrap("get");
        if (trap != null)
            return trap.Call(Handler, [Target, new JSString(propertyKey), this]);
        return Target.Get(propertyKey);
    }

    public override bool Set(JSValue propertyKey, JSValue value)
    {
        var trap = GetTrap("set");
        if (trap != null)
            return trap.Call(Handler, [Target, propertyKey, value, this]).ToBoolean();
        return Target.Set(propertyKey, value);
    }

    public override bool Set(string propertyKey, JSValue value)
    {
        var trap = GetTrap("set");
        if (trap != null)
            return trap.Call(Handler, [Target, new JSString(propertyKey), value, this]).ToBoolean();
        return Target.Set(propertyKey, value);
    }

    public override bool Has(JSValue propertyKey)
    {
        var trap = GetTrap("has");
        if (trap != null)
            return trap.Call(Handler, [Target, propertyKey]).ToBoolean();
        return Target.Has(propertyKey);
    }

    public override bool Has(string propertyKey)
    {
        var trap = GetTrap("has");
        if (trap != null)
            return trap.Call(Handler, [Target, new JSString(propertyKey)]).ToBoolean();
        return Target.Has(propertyKey);
    }

    public override bool Delete(JSValue propertyKey)
    {
        var trap = GetTrap("deleteProperty");
        if (trap != null)
            return trap.Call(Handler, [Target, propertyKey]).ToBoolean();
        return Target.Delete(propertyKey);
    }

    public override JSValue Call(JSValue thisArg, JSValue[] args)
    {
        var trap = GetTrap("apply");
        if (trap != null)
        {
            var argsArray = Environment.Realm.Current.CreateArray(args);
            return trap.Call(Handler, [Target, thisArg, argsArray]);
        }
        return Target.Call(thisArg, args);
    }

    public override JSValue Construct(JSValue[] args, JSValue? newTarget = null)
    {
        var trap = GetTrap("construct");
        if (trap != null)
        {
            var argsArray = Environment.Realm.Current.CreateArray(args);
            return trap.Call(Handler, [Target, argsArray, newTarget ?? this]);
        }
        return Target.Construct(args, newTarget);
    }

    private JSFunction? GetTrap(string name)
    {
        var trap = Handler.Get(new JSString(name));
        if (trap.IsNullOrUndefined) return null;
        if (trap is JSFunction fn) return fn;
        throw new JSTypeError($"Proxy handler trap '{name}' is not a function");
    }

    public override string ToStringJS() => Target.ToStringJS();
}
