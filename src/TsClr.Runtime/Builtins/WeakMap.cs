using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const wm = new WeakMap();
///   wm.set(obj, "value");
///   wm.get(obj)  // "value"
/// </summary>
[JSExport("WeakMap")]
public class WeakMap : JSObject
{
    // Keyed by the object itself (weakly): two objects can share a hash code
    private sealed class Slot(JSValue value) { public JSValue Value = value; }
    private readonly System.Runtime.CompilerServices.ConditionalWeakTable<JSObject, Slot> _store = new();
    private static JSObject Key(JSValue[] args) => args[0].AsObject()!;

    public JSValue Get(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object) return JSValue.Undefined;
        return _store.TryGetValue(Key(args), out var slot) ? slot.Value : JSValue.Undefined;
    }

    public JSValue Set(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object)
            throw new JSTypeError("Invalid value used as weak map key");
        _store.AddOrUpdate(Key(args), new Slot(args.Length > 1 ? args[1] : JSValue.Undefined));
        return JSValue.FromObject(this);
    }

    public bool Has(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object) return false;
        return _store.TryGetValue(Key(args), out _);
    }

    /// <summary>TS6/ES2025: WeakMap.prototype.getOrInsert(key, defaultValue)</summary>
    public JSValue GetOrInsert(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object)
            throw new JSTypeError("Invalid value used as weak map key");
        if (_store.TryGetValue(Key(args), out var existing)) return existing.Value;
        var defaultValue = args.Length > 1 ? args[1] : JSValue.Undefined;
        _store.AddOrUpdate(Key(args), new Slot(defaultValue));
        return defaultValue;
    }

    /// <summary>TS6/ES2025: WeakMap.prototype.getOrInsertComputed(key, callbackFn)</summary>
    public JSValue GetOrInsertComputed(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object)
            throw new JSTypeError("Invalid value used as weak map key");
        if (_store.TryGetValue(Key(args), out var existing)) return existing.Value;
        var callbackFn = args.Length > 1 ? args[1] : JSValue.Undefined;
        var computed = callbackFn.Call(JSValue.Undefined, [args[0]]);
        _store.AddOrUpdate(Key(args), new Slot(computed));
        return computed;
    }

    [JSExport("delete")]
    public bool Remove(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object) return false;
        return _store.Remove(Key(args));
    }
}
