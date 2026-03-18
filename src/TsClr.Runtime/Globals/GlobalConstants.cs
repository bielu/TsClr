using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Globals;

/// <summary>
/// Global constants: NaN, Infinity, undefined.
/// Registered via [JSExport] — automatically installed by JSBindingRegistry.
///
/// Note: globalThis is a self-reference to the global object and cannot use this pattern.
/// </summary>
[JSExport]
public static class GlobalConstants
{
    [JSExport("NaN")]
    public static double NaN => double.NaN;

    [JSExport("Infinity")]
    public static double Infinity => double.PositiveInfinity;

    [JSExport("undefined")]
    public static JSValue Undefined => JSValue.Undefined;
}
