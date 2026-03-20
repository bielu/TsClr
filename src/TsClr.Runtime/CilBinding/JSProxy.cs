namespace TsClr.Runtime.CilBinding;

/// <summary>
/// JavaScript Proxy object — intercepts operations on a target via handler traps.
/// Spec reference: ES §28.2
/// </summary>
public class JSProxy(JSObject target, JSObject handler) : JSObject
{
    public JSObject Target { get; } = target;
    public JSObject Handler { get; } = handler;

    public override JSValue TsClrGet(JSValue propertyKey)
    {
        var trap = GetTrap("get");
        if (trap != null)
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), propertyKey, JSValue.FromObject(this)]);
        return Target.TsClrGet(propertyKey);
    }

    public override JSValue TsClrGet(string propertyKey)
    {
        var trap = GetTrap("get");
        if (trap != null)
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), JSValue.FromString(propertyKey), JSValue.FromObject(this)]);
        return Target.TsClrGet(propertyKey);
    }

    public override bool TsClrSet(JSValue propertyKey, JSValue value)
    {
        var trap = GetTrap("set");
        if (trap != null)
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), propertyKey, value, JSValue.FromObject(this)]).ToBoolean();
        return Target.TsClrSet(propertyKey, value);
    }

    public override bool TsClrSet(string propertyKey, JSValue value)
    {
        var trap = GetTrap("set");
        if (trap != null)
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), JSValue.FromString(propertyKey), value, JSValue.FromObject(this)]).ToBoolean();
        return Target.TsClrSet(propertyKey, value);
    }

    public override bool TsClrHas(JSValue propertyKey)
    {
        var trap = GetTrap("has");
        if (trap != null)
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), propertyKey]).ToBoolean();
        return Target.TsClrHas(propertyKey);
    }

    public override bool TsClrHas(string propertyKey)
    {
        var trap = GetTrap("has");
        if (trap != null)
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), JSValue.FromString(propertyKey)]).ToBoolean();
        return Target.TsClrHas(propertyKey);
    }

    public override bool TsClrDelete(JSValue propertyKey)
    {
        var trap = GetTrap("deleteProperty");
        if (trap != null)
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), propertyKey]).ToBoolean();
        return Target.TsClrDelete(propertyKey);
    }

    public JSValue Call(JSValue thisArg, JSValue[] args)
    {
        var trap = GetTrap("apply");
        if (trap != null)
        {
            var argsArray = Environment.Realm.Current.CreateArray(args);
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), thisArg, JSValue.FromObject(argsArray)]);
        }
        if (Target is JSFunction targetFn)
            return targetFn.Call(thisArg, args);
        throw new JSTypeError("Proxy target is not callable");
    }

    public JSValue Construct(JSValue[] args, JSValue? newTarget = null)
    {
        var trap = GetTrap("construct");
        if (trap != null)
        {
            var argsArray = Environment.Realm.Current.CreateArray(args);
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), JSValue.FromObject(argsArray), newTarget ?? JSValue.FromObject(this)]);
        }
        if (Target is JSFunction targetFn)
            return targetFn.Construct(args, newTarget);
        throw new JSTypeError("Proxy target is not a constructor");
    }

    private JSFunction? GetTrap(string name)
    {
        var trap = Handler.TsClrGet(name);
        if (trap.IsNullOrUndefined) return null;
        if (trap.AsFunction() is { } fn) return fn;
        throw new JSTypeError($"Proxy handler trap '{name}' is not a function");
    }

    public override string ToStringJS() => Target.ToStringJS();
}
