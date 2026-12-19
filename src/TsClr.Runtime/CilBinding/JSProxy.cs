namespace TsClr.Runtime.CilBinding;

/// <summary>
/// JavaScript Proxy object — intercepts operations on a target via handler traps.
/// Spec reference: ES §28.2
/// </summary>
public class JSProxy(JSObject target, JSObject handler) : JSObject
{
    public JSObject Target { get; } = target;
    public JSObject Handler { get; } = handler;

    /// <summary>The object scripts see: this one, or the function that stands for a proxy of a function</summary>
    internal JSObject? Outer { get; private init; }
    private JSValue Receiver => JSValue.FromObject(Outer ?? this);

    /// <summary>new Proxy(target, handler). A proxy of a function can be called, so it has to be a JSFunction</summary>
    public static JSObject Create(JSObject target, JSObject handler) =>
        target is JSFunction function
            ? new JSCallableProxy(function, handler)
            : new JSProxy(target, handler) { Prototype = target.Prototype };

    internal static JSProxy For(JSCallableProxy outer, JSObject target, JSObject handler) =>
        new(target, handler) { Outer = outer, Prototype = target.Prototype };

    public override JSValue TsClrGet(JSValue propertyKey)
    {
        var trap = GetTrap("get");
        if (trap != null)
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), propertyKey, Receiver]);
        return Target.TsClrGet(propertyKey);
    }

    public override JSValue TsClrGet(string propertyKey)
    {
        var trap = GetTrap("get");
        if (trap != null)
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), JSValue.FromString(propertyKey), Receiver]);
        return Target.TsClrGet(propertyKey);
    }

    public override bool TsClrSet(JSValue propertyKey, JSValue value)
    {
        var trap = GetTrap("set");
        if (trap != null)
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), propertyKey, value, Receiver]).ToBoolean();
        return Target.TsClrSet(propertyKey, value);
    }

    public override bool TsClrSet(string propertyKey, JSValue value)
    {
        var trap = GetTrap("set");
        if (trap != null)
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), JSValue.FromString(propertyKey), value, Receiver]).ToBoolean();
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

    public override string[] OwnPropertyKeys()
    {
        var trap = GetTrap("ownKeys");
        if (trap == null) return Target.OwnPropertyKeys();
        return Operations.JSRuntime.Iterate(trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target)])).Select(ToPropertyKey).ToArray();
    }

    // The traps of these two are not supported; without one they are the target's
    public override PropertyDescriptor? GetOwnPropertyDescriptor(string key) => Target.GetOwnPropertyDescriptor(key);
    public override bool DefineOwnProperty(string key, PropertyDescriptor desc) => Target.DefineOwnProperty(key, desc);
    public override IEnumerable<KeyValuePair<string, PropertyDescriptor>> OwnPropertyEntries() => Target.OwnPropertyEntries();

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
            return trap.Call(JSValue.FromObject(Handler), [JSValue.FromObject(Target), JSValue.FromObject(argsArray), newTarget ?? Receiver]);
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


/// <summary>The proxy of a function: a function whose calls, constructions and properties all go to the proxy behind it</summary>
public sealed class JSCallableProxy : JSFunction
{
    private readonly JSProxy? _proxy; // null while the base constructor runs

    public JSCallableProxy(JSFunction target, JSObject handler) : this(new Slot(), target)
    {
        _proxy = JSProxy.For(this, target, handler);
        _slot.Proxy = _proxy;
        Prototype = target.Prototype;
    }

    private sealed class Slot { public JSProxy Proxy = null!; }
    private readonly Slot _slot;

    private JSCallableProxy(Slot slot, JSFunction target)
        : base((thisArg, args) => slot.Proxy.Call(thisArg, args), (args, newTarget) => slot.Proxy.Construct(args, newTarget), target.FunctionName, target.Length)
        => _slot = slot;

    public override JSValue TsClrGet(JSValue key) => _proxy?.TsClrGet(key) ?? base.TsClrGet(key);
    public override JSValue TsClrGet(string key) => _proxy?.TsClrGet(key) ?? base.TsClrGet(key);
    public override bool TsClrSet(JSValue key, JSValue value) => _proxy?.TsClrSet(key, value) ?? base.TsClrSet(key, value);
    public override bool TsClrSet(string key, JSValue value) => _proxy?.TsClrSet(key, value) ?? base.TsClrSet(key, value);
    public override bool TsClrHas(JSValue key) => _proxy?.TsClrHas(key) ?? base.TsClrHas(key);
    public override bool TsClrHas(string key) => _proxy?.TsClrHas(key) ?? base.TsClrHas(key);
    public override bool TsClrDelete(JSValue key) => _proxy?.TsClrDelete(key) ?? base.TsClrDelete(key);
    public override string[] OwnPropertyKeys() => _proxy?.OwnPropertyKeys() ?? base.OwnPropertyKeys();
    public override PropertyDescriptor? GetOwnPropertyDescriptor(string key) => _proxy != null ? _proxy.GetOwnPropertyDescriptor(key) : base.GetOwnPropertyDescriptor(key);
    public override bool DefineOwnProperty(string key, PropertyDescriptor desc) => _proxy?.DefineOwnProperty(key, desc) ?? base.DefineOwnProperty(key, desc);
    public override IEnumerable<KeyValuePair<string, PropertyDescriptor>> OwnPropertyEntries() => _proxy?.OwnPropertyEntries() ?? base.OwnPropertyEntries();
}
