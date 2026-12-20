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
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.AggressiveInlining)]
    public static int ToInt32(double n)
    {
        var whole = (int)n; // what does not fit becomes the nearest int, and is then not equal
        return whole == n ? whole : OtherToInt32(n);
    }

    private static int OtherToInt32(double n)
    {
        // The lower half of the 64-bit integer is the remainder of 2^32 already
        if (n is > long.MinValue and < long.MaxValue) return unchecked((int)(long)n);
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
