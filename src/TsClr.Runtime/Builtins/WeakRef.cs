using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const ref = new WeakRef(obj);
///   ref.deref()  // obj or undefined
/// </summary>
[JSExport("WeakRef")]
public class WeakRef : JSObject
{
    private readonly WeakReference<JSObject>? _ref;

    public WeakRef(JSValue[] args)
    {
        var target = args.Length > 0 ? args[0] : JSValue.Undefined;
        _ref = target.Type == JSType.Object ? new WeakReference<JSObject>(target.AsObject()) : null;
    }

    public JSValue Deref()
    {
        if (_ref != null && _ref.TryGetTarget(out var obj))
            return JSValue.FromObject(obj);
        return JSValue.Undefined;
    }
}
