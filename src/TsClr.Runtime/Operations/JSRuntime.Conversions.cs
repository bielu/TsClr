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
        return ToInt32(value.ToNumber());
    }

    /// <summary>ES §7.1.6: the number without its fraction, modulo 2^32</summary>
    public static int ToInt32(double n)
    {
        if (n is >= int.MinValue and <= int.MaxValue) return (int)n;
        if (!double.IsFinite(n)) return 0;
        return unchecked((int)(long)(Math.Truncate(n) % 4294967296.0));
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
