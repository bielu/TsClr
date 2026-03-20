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
    private readonly HashSet<int> _store = new();

    public WeakSet Add(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object)
            throw new JSTypeError("Invalid value used in weak set");
        _store.Add(System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(args[0]));
        return this;
    }

    public bool Has(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object) return false;
        return _store.Contains(System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(args[0]));
    }

    [JSExport("delete")]
    public bool Remove(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object) return false;
        return _store.Remove(System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(args[0]));
    }
}
