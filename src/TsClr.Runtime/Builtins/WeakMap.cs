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
        var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(args[0]);
        return _store.TryGetValue(id, out var val) ? val : JSValue.Undefined;
    }

    public JSValue Set(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object)
            throw new JSTypeError("Invalid value used as weak map key");
        var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(args[0]);
        _store[id] = args.Length > 1 ? args[1] : JSValue.Undefined;
        return JSBindingRegistry.Wrap(Environment.Realm.Current, this);
    }

    public bool Has(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object) return false;
        var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(args[0]);
        return _store.ContainsKey(id);
    }

    [JSExport("delete")]
    public bool Remove(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object) return false;
        var id = System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(args[0]);
        return _store.Remove(id);
    }
}
