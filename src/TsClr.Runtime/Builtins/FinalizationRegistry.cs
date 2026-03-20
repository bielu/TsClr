using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const registry = new FinalizationRegistry(callback);
///   registry.register(obj, "held value");
///   // callback fires when obj is GC'd (no-op in current implementation)
/// </summary>
[JSExport("FinalizationRegistry")]
public class FinalizationRegistry : JSObject
{
    [JSIgnore] internal readonly JSValue Callback;

    public FinalizationRegistry(JSValue[] args)
    {
        if (args.Length == 0 || !args[0].IsCallable)
            throw new JSTypeError("FinalizationRegistry requires a callback function");
        Callback = args[0];
    }

    public void Register(JSValue[] args)
    {
        if (args.Length == 0 || args[0].Type != JSType.Object)
            throw new JSTypeError("target must be an object");
        // No-op — GC callback integration is future work
    }

    public void Unregister(JSValue[] args) { }
}
