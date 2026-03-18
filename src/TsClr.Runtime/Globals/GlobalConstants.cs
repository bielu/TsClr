namespace TsClr.Runtime.Globals;

/// <summary>
/// Global constants: NaN, Infinity, undefined.
/// Registered via [JSScope("global")] — automatically installed by JSBindingRegistry.
///
/// Note: globalThis is a self-reference to the global object and cannot use this pattern.
/// </summary>
[JSScope("global")]
public static class GlobalConstants
{
    [JSProperty("NaN")]
    public static double NaN => double.NaN;

    [JSProperty("Infinity")]
    public static double Infinity => double.PositiveInfinity;

    [JSProperty("undefined")]
    public static JSValue Undefined => JSValue.Undefined;
}
