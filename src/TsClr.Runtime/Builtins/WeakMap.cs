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
    private readonly Dictionary<int, JSValue> _store = new();

    public JSValue Get(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object) return JSValue.Undefined;
        var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(args[0].AsObject());
        return _store.TryGetValue(id, out var val) ? val : JSValue.Undefined;
    }

    public JSValue Set(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object)
            throw new JSTypeError("Invalid value used as weak map key");
        var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(args[0].AsObject());
        _store[id] = args.Length > 1 ? args[1] : JSValue.Undefined;
        return JSValue.FromObject(this);
    }

    public bool Has(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object) return false;
        var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(args[0].AsObject());
        return _store.ContainsKey(id);
    }

    /// <summary>TS6/ES2025: WeakMap.prototype.getOrInsert(key, defaultValue)</summary>
    public JSValue GetOrInsert(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object)
            throw new JSTypeError("Invalid value used as weak map key");
        var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(args[0].AsObject());
        if (_store.TryGetValue(id, out var val)) return val;
        var defaultValue = args.Length > 1 ? args[1] : JSValue.Undefined;
        _store[id] = defaultValue;
        return defaultValue;
    }

    /// <summary>TS6/ES2025: WeakMap.prototype.getOrInsertComputed(key, callbackFn)</summary>
    public JSValue GetOrInsertComputed(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object)
            throw new JSTypeError("Invalid value used as weak map key");
        var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(args[0].AsObject());
        if (_store.TryGetValue(id, out var val)) return val;
        var callbackFn = args.Length > 1 ? args[1] : JSValue.Undefined;
        var computed = callbackFn.Call(JSValue.Undefined, [args[0]]);
        _store[id] = computed;
        return computed;
    }

    [JSExport("delete")]
    public bool Remove(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object) return false;
        var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(args[0].AsObject());
        return _store.Remove(id);
    }
}
