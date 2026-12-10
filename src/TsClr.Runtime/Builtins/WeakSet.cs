using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const ws = new WeakSet();
///   ws.add(obj);
///   ws.has(obj)  // true
/// </summary>
[JSExport("WeakSet")]
public class WeakSet : JSObject
{
    // Keyed by the object itself (weakly): a hash code of the boxed value never matched, and two objects can share a hash code
    private readonly System.Runtime.CompilerServices.ConditionalWeakTable<JSObject, object> _store = new();

    public WeakSet Add(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object)
            throw new JSTypeError("Invalid value used in weak set");
        _store.AddOrUpdate(args[0].AsObject()!, this);
        return this;
    }

    public bool Has(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object) return false;
        return _store.TryGetValue(args[0].AsObject()!, out _);
    }

    [JSExport("delete")]
    public bool Remove(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object) return false;
        return _store.Remove(args[0].AsObject()!);
    }
}
