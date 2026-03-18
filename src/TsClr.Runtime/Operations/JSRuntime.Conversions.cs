using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Operations;

/// <summary>
/// ECMAScript type conversion helpers.
/// Spec reference: ES §7.1
/// </summary>
public static partial class JSRuntime
{
    public static int ToInt32(JSValue value)
    {
        var n = value.ToNumber();
        if (double.IsNaN(n) || double.IsInfinity(n) || n == 0) return 0;
        return (int)(long)n;
    }

    public static uint ToUint32(JSValue value)
        => (uint)ToInt32(value);

    public static bool ToBoolean(JSValue value)
        => value.ToBoolean();

    public static double ToNumber(JSValue value)
        => value.ToNumber();

    public static string ToString(JSValue value)
        => value.ToStringJS();
}
